const db = require('../config/rdsDb');
const rbac = require('../utils/rbac');
const sms = require('./sms.service');

const DEFAULT_DLT_TEMPLATE_ID = process.env.DLT_TEMPLATE_ID || '1077529980085199915';

// Rate limiting: 2-hour cooldown per unique coach + fault combination to prevent credit drainage
const _smsCooldown = new Map();
const SMS_COOLDOWN_MS = 30 * 60 * 1000; // 30 minutes — matches shortest watcher reminder

function isThrottled(dedupKey) {
  if (!dedupKey) return false;
  const lastSent = _smsCooldown.get(dedupKey);
  const now = Date.now();
  if (lastSent && (now - lastSent) < SMS_COOLDOWN_MS) {
    const remainingMins = Math.ceil((SMS_COOLDOWN_MS - (now - lastSent)) / 60000);
    console.log(`⏳ [SMS Throttled] Cooldown active for "${dedupKey}" (${remainingMins}m remaining). Skipping duplicate SMS.`);
    return true;
  }
  _smsCooldown.set(dedupKey, now);
  if (_smsCooldown.size > 500) {
    for (const [k, v] of _smsCooldown.entries()) {
      if (now - v >= SMS_COOLDOWN_MS) _smsCooldown.delete(k);
    }
  }
  return false;
}

/**
 * Resolve SMS recipients for an alert based on location + severity or pre-resolved targetUserIds.
 * @param {string} location - division/region/zone name
 * @param {string} severity - 'critical' | 'warning' | 'info'
 * @param {Array<number>} [targetUserIds] - optional list of pre-authorized user_ids
 * @returns {Promise<Array<{user_id, first_name, mobile_number, role_name}>>}
 */
async function getRecipients(location, severity, targetUserIds = null) {
  let sql = `
    SELECT u.user_id, u.first_name, u.email, u.mobile_number, u.role_id,
           rm.name AS role_name, d.name AS division_name, r.name AS region_name, z.name AS zone_name
    FROM user_master u
    LEFT JOIN role_master rm ON rm.id = u.role_id
    LEFT JOIN division_master d ON d.id = u.division_id
    LEFT JOIN region_master r ON r.id = u.region_id
    LEFT JOIN zone_master z ON z.id = u.zone_id
    WHERE u.mobile_number IS NOT NULL AND LOWER(u.approval_status) = 'approved'`;
  const params = [];

  if (targetUserIds && Array.isArray(targetUserIds) && targetUserIds.length > 0) {
    params.push(targetUserIds);
    sql += ` AND u.user_id = ANY($${params.length})`;
  }

  const { data: users, error } = await db.query(sql, params);
  if (error || !users) {
    console.error('❌ [SMS] Error fetching recipients:', error?.message);
    return [];
  }

  // If specific authorized user IDs were passed, filter only for valid phone numbers
  if (targetUserIds && targetUserIds.length > 0) {
    return users.filter(u => u.mobile_number && String(u.mobile_number).trim().length >= 8);
  }

  if (!location) return [];
  const loc = String(location).trim().toLowerCase();

  return users.filter(u => {
    if (!u.mobile_number || String(u.mobile_number).trim().length < 8) return false;

    // Only the tester receives SMS for every division; everyone else
    // (any role) only for their own division.
    if (String(u.email || '').trim().toLowerCase() === 'tester@example.com') return true;

    const divName = u.division_name || '';
    const regName = u.region_name || '';
    const zoneName = u.zone_name || '';
    const userLoc = (divName || regName || zoneName).toLowerCase();

    if (!userLoc) return false;
    return userLoc === loc || rbac.locationMatches(userLoc, loc);
  });
}

/**
 * Send SMS alert to authorized recipients for a location.
 * Uses the approved DLT template ID.
 */
async function sendLocationAlert(location, severity, message, templateId, targetUserIds = null, dedupKey = null) {
  if (dedupKey && isThrottled(dedupKey)) {
    return [];
  }

  const finalTemplateId = templateId || DEFAULT_DLT_TEMPLATE_ID;
  const recipients = await getRecipients(location, severity, targetUserIds);
  console.log(`[SMS] Sending alert to ${recipients.length} recipient(s) for location=${location} dedupKey=${dedupKey || 'none'}`);
  
  const results = [];
  for (const r of recipients) {
    if (!r.mobile_number) continue;
    const res = await sms.sendAlert(r.mobile_number, message, finalTemplateId);
    results.push({ user_id: r.user_id, phone: r.mobile_number, ...res });
  }
  return results;
}

function clearCooldown(pattern) {
  for (const key of _smsCooldown.keys()) {
    if (key.includes(pattern)) {
      console.log(`[SMS] Cooldown cleared for "${key}" (device re-armed)`);
      _smsCooldown.delete(key);
    }
  }
}

module.exports = { getRecipients, sendLocationAlert, clearCooldown, DEFAULT_DLT_TEMPLATE_ID };

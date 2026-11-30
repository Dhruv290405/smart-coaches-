const admin = require("../config/firebase");
const supabaseAdmin = require("../config/supabaseAdmin");
const rbac = require("./rbac");
const emailService = require("./emailService");
const smsAlertService = require("../services/smsAlert.service");

const DLT_TEMPLATE_ID = process.env.DLT_TEMPLATE_ID || '1077529980085199915';

// Location used for alerts from devices that are not registered to any
// division. It matches no division, so only unrestricted accounts (tester /
// system administrators) receive the alert - never another division's users.
const UNREGISTERED_LOCATION = 'Unregistered Device';
const DLT_CONTENT_TEMPLATE = `SmartCoaches Railway Coach Monitoring Alert: {#var#}. Immediate action required for coach safety. Please check dashboard immediately. -Mirtha technology`;

/**
 * Evaluates whether an alert qualifies for cellular SMS dispatch
 * based on critical railway safety thresholds.
 */
function shouldSendSmsForAlert(type, payload = {}, severity = 'warning') {
  if (payload.send_sms === false) return false;

  const t = String(type || '').toUpperCase();
  const sev = String(severity || '').toLowerCase();

  // 1. Hot Axle: ONLY if critical temperature warning
  if (t.includes('HOT_AXLE') || t.includes('AXLE')) {
    return sev === 'critical' || payload.status === 'Critical';
  }

  // 2. Brake Binding & CR Overcharge: ONLY if severe/emergency flag AND 3+ consecutive logs confirmed
  if (t.includes('BRAKE') || t.includes('OVERCHARGE')) {
    return payload.send_sms === true;
  }

  // 3. BC Pressure: ONLY if pressure status critical
  if (t.includes('BC_PRESSURE') || t.includes('PRESSURE')) {
    return sev === 'critical' || payload.status === 'Critical';
  }

  // 4. Bad Odour: ONLY when CRITICAL (gas > threshold or Combined Index >= 250)
  if (t.includes('ODOUR') || t.includes('ODOR')) {
    return Boolean(payload.send_sms);
  }

  return payload.send_sms === true || sev === 'critical';
}

/**
 * Builds the exact SMS message fitting the approved DLT content template:
 * SmartCoaches Railway Coach Monitoring Alert: {#var#}. Immediate action required for coach safety. Please check dashboard immediately. -Mirtha technology
 *
 * Formats variable as: Alert: {Fault_Name} in Train {Train_No}, Coach_Unique Id {Coach_No}
 */
function getShortFaultLabel(title, type, severity) {
  const str = `${type || ''} ${title || ''}`.toUpperCase();
  if (str.includes('BRAKE') || str.includes('BINDING')) return 'Brake Binding';
  if (str.includes('OVERCHARGE') || str.includes('CR_OVERCHARGE')) return 'CR Overcharge';
  if (str.includes('EMERGENCY')) return 'Emergency Brake';
  if (str.includes('DV') && str.includes('DEFECT')) return 'DV BC Defect';
  if (str.includes('HOT_AXLE') || str.includes('HOT AXLE') || str.includes('AXLE')) return 'Hot Axle';
  if (str.includes('ODOUR') || str.includes('ODOR')) return 'Bad Odour';
  if (str.includes('ACP')) return 'ACP Alert';
  if (str.includes('WATER')) return 'Low Water';
  if (str.includes('DIESEL') || str.includes('FUEL')) return 'Low Diesel';
  let clean = String(title || 'Alert').trim().replace(/^Alert:\s*/i, '');
  if (clean.includes(' in Train')) clean = clean.split(' in Train')[0].trim();
  if (clean.length > 14) clean = clean.slice(0, 14).trim();
  return clean || 'Critical Alert';
}

function buildDltSmsMessage(title, data = {}) {
  const faultLabel = getShortFaultLabel(title, data.type || data.module || data.fault_name || '', data.severity);
  const trainNo = data.train_no || data.Train_no || data.train_number || '';
  const coachNo = data.coach_no || data.coach_number || data.coachNo || '';
  let variableText = faultLabel;
  if (trainNo) variableText += ` Train ${trainNo}`;
  if (coachNo) variableText += ` Coach ${coachNo}`;
  return `SmartCoaches Railway Coach Monitoring Alert: ${variableText}. Immediate action required for coach safety. Please check dashboard immediately. -Mirtha technology`;
}

/**
 * Map an in-app notification `type` to an RBAC module key. Types that are not
 * tied to a division-scoped telemetry module map to null (never scoped).
 */
const TYPE_TO_MODULE = {
  ODOUR: 'odour',
  HOT_AXLE: 'hot_axle_section2',
  ACP: 'acp',
  BRAKE_BINDING: 'brake_binding',
  CR_OVERCHARGE: 'brake_binding',
  WATER: null,
  DIESEL: null,
};

/**
 * Only these module keys are division-scoped. Anything else (e.g. diesel, water)
 * is broadcast to everyone as before so we never silently drop alerts.
 */
const SCOPED_MODULES = new Set([
  'acp',
  'hot_axle_section1',
  'hot_axle_section2',
  'bc_pressure',
  'sensor_config',
  'odour',
  'brake_binding',
]);

const ACP_ALERT_NOTIFICATIONS_ENABLED = false;

function isAcpAlertNotification(type, data = {}, scope = {}) {
  if (ACP_ALERT_NOTIFICATIONS_ENABLED) return false;
  return String(type || '').trim().toUpperCase() === 'ACP'
    || String(scope.module || data.module || '').trim().toLowerCase() === 'acp';
}

function resolveModuleKey(type, data = {}) {
  const fromData = data && data.module ? String(data.module) : null;
  const mappedType = TYPE_TO_MODULE[type] || null;
  const key = fromData && SCOPED_MODULES.has(fromData) ? fromData : mappedType;
  return key && SCOPED_MODULES.has(key) ? key : null;
}

/**
 * Decide whether a (pseudo) user should receive a notification for `moduleKey`.
 * Admins always receive. Users whose division is not in the module map keep the
 * legacy "receive everything" behaviour.
 */
function normaliseLocationAlias(str) {
  if (!str) return '';
  let s = String(str).trim().toLowerCase();
  s = s.replace(/[\(\)\-_]/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.includes('kolkatta') || s.includes('kolkata') || s.includes('howrah')) {
    return 'kolkata_howrah';
  }
  return s;
}

// Location values that do not identify a division.
function isUnknownLocation(location) {
  const v = String(location == null ? '' : location).trim().toLowerCase();
  return !v || v === 'unknown' || v === 'n/a' || v === 'na' || v === 'all' || v === 'null' || v === 'undefined';
}

function locationMatchesScope(userLocations, targetLocation) {
  // An unknown target never matches a division (it used to match everyone).
  if (isUnknownLocation(targetLocation)) return false;

  const normTarget = normaliseLocationAlias(targetLocation);

  return userLocations.some((loc) => {
    const normUserLoc = normaliseLocationAlias(loc);
    if (!normUserLoc) return false;
    if (normUserLoc === normTarget) return true;
    return rbac.locationMatches(normUserLoc, normTarget);
  });
}

function userMatchesScope(user, moduleKey, location) {
  // Tester only: every division.
  if (rbac.isUnrestrictedUser(user)) return true;

  if (!rbac.getUserLocation(user)) return false;

  const knownLocation = !isUnknownLocation(location);

  // An alert with neither a module nor a known location cannot be attributed
  // to a division, so it must not go to any division's users.
  if (!moduleKey && !knownLocation) return false;

  if (moduleKey && !rbac.isModuleLocationOwner(user, moduleKey)) return false;

  if (knownLocation) {
    const locs = rbac.getUserLocations(user);
    if (!locationMatchesScope(locs, location)) return false;
  } else if (rbac.getModuleOwnerLocations(moduleKey).length !== 1) {
    // No known location and the module is shared by several divisions
    // (e.g. brake binding): it cannot be attributed -> tester only.
    return false;
  }
  return true;
}

/**
 * Resolve the FCM tokens + user ids that should receive a notification for the
 * given module (and optional location).
 */
async function resolveRecipients(moduleKey, location = null) {
  const { data: rows, error } = await supabaseAdmin
    .from('user_fcm_tokens')
    .select('id, fcm_token, user_id')
    .order('id', { ascending: false });

  if (error) {
    console.error("❌ Failed to fetch FCM tokens:", error.message);
    return { tokens: [], userIds: [] };
  }

  // Candidates are ALL approved users (not only those with a phone token), so
  // every user of the alert's division gets the in-app notification. Scope is
  // then applied per user: own division only; tester sees every division.
  const { data: users, error: userErr } = await supabaseAdmin
    .from('user_master')
    .select(`
      user_id, email, role_id,
      zone_master!left(name),
      division_master!left(name),
      region_master!left(name)
    `)
    .ilike('approval_status', 'approved');
  console.log("[push-debug] moduleKey=" + moduleKey + " location=" + location + " tokenRows=" + (rows || []).length + " approvedUsers=" + (users || []).length);

  if (userErr) {
    console.error("❌ Failed to fetch users for notification scoping:", userErr.message);
    return { tokens: [], userIds: [] };
  }

  const allowedUserIds = new Set();
  for (const u of (users || [])) {
    const pseudo = {
      user_id: u.user_id,
      email: u.email,
      role_id: u.role_id,
      zone_name: Array.isArray(u.zone_master) ? u.zone_master[0]?.name : u.zone_master?.name || null,
      division_name: Array.isArray(u.division_master) ? u.division_master[0]?.name : u.division_master?.name || null,
      region_name: Array.isArray(u.region_master) ? u.region_master[0]?.name : u.region_master?.name || null,
    };
    if (userMatchesScope(pseudo, moduleKey, location)) allowedUserIds.add(u.user_id);
  }

  // Pick the most recent active tokens per allowed user (up to 3 per user) to avoid
  // slow broadcasts to dozens of expired tokens.
  const userTokenCount = {};
  const tokens = [];
  const seenTokens = new Set();
  for (const row of (rows || [])) {
    if (row.fcm_token && allowedUserIds.has(row.user_id)) {
      if (!seenTokens.has(row.fcm_token)) {
        seenTokens.add(row.fcm_token);
        const count = userTokenCount[row.user_id] || 0;
        if (count < 3) {
          userTokenCount[row.user_id] = count + 1;
          tokens.push(row.fcm_token);
        }
      }
    }
  }

  console.log("[push-debug] allowedUserIds=" + allowedUserIds.size + " finalTokens=" + tokens.length);
  return { tokens, userIds: [...allowedUserIds] };
}

/**
 * Send push notification via FCM
 */
async function sendPushNotification(fcmToken, title, body, data = {}) {
  const payloadData = {
    route: '/notifications',
    ...data,
  };

  const message = {
    token: fcmToken,
    notification: {
      title,
      body,
    },
    android: {
      priority: 'high',
      notification: {
        channelId: 'high_importance_channel',
        sound: 'default',
        priority: 'high',
        defaultSound: true,
        defaultVibrateTimings: true,
        clickAction: 'FLUTTER_NOTIFICATION_CLICK',
        visibility: 'public',
      },
    },
    data: Object.fromEntries(
      Object.entries(payloadData).map(([k, v]) => [k, String(v != null ? v : '')])
    ),
  };

  try {
    const response = await admin.messaging().send(message);
    console.log(`✅ [FCM] Notification sent to ${fcmToken.slice(0, 10)}...: ${response}`);
    return response;
  } catch (error) {
    console.error(`❌ [FCM] Error for token ${fcmToken.slice(0, 10)}...:`, error.code || error.message);
    if (
      error.code === 'messaging/registration-token-not-registered' ||
      error.code === 'messaging/invalid-registration-token' ||
      (error.message && error.message.includes('Requested entity was not found'))
    ) {
      supabaseAdmin
        .from('user_fcm_tokens')
        .delete()
        .eq('fcm_token', fcmToken)
        .then(() => console.log(`🧹 [FCM] Cleaned stale token ${fcmToken.slice(0, 10)}... from DB`))
        .catch(() => {});
    }
  }
}

/**
 * Broadcast a push notification to the users authorized for the notification's
 * module (division-scoped via RBAC) AND save an in-app notification row for the
 * same users (so it appears in each user's bell).
 *
 * `scope.location` (optional) further narrows recipients to that location.
 */
async function broadcastPushNotification(title, body, type, data = {}, scope = {}) {
  try {
    if (isAcpAlertNotification(type, data, scope)) return;

    const moduleKey = scope.module || resolveModuleKey(type, data);
    const location = scope.location || data.location || data.train_location || null;

    const { tokens, userIds } = await resolveRecipients(moduleKey, location);
    console.log(`[push] module=${moduleKey} location=${location} tokens=${tokens.length} users=${userIds.length}`);

    await Promise.allSettled(tokens.map((token) => sendPushNotification(token, title, body, { type, ...data })));

    await saveInAppNotifications(title, body, type, userIds);

    // Email channel (Brevo) — only for allow-listed alert types, throttled.
    // When a location is known, email only users whose data scope matches it.
    // scope.email === false skips email for this alert (e.g. odour warnings).
    if (scope.email !== false) {
      await emailService.sendAlertEmails(userIds, title, body, type, { location });
    }

    // SMS channel — location-scoped, severity-based recipient filtering.
    // scope.sms === false skips SMS for this alert.
    const severity = (data && data.severity) ? String(data.severity).toLowerCase() : 'warning';
    if (scope.sms !== false && location && shouldSendSmsForAlert(type, data, severity)) {
      try {
        const smsMessage = buildDltSmsMessage(title, { ...data, type });
        const dedupKey = `${type}_${location}_${data.coach_no || ''}_${data.fault_name || ''}`;
        await smsAlertService.sendLocationAlert(location, severity, smsMessage, DLT_TEMPLATE_ID, null, dedupKey);
      } catch (smsErr) {
        console.error('❌ SMS alert error:', smsErr.message);
      }
    }
  } catch (err) {
    console.error("ERR", err.message);
  }
}

/**
 * Save in-app notification rows for the given user ids. When `userIds` is not
 * provided, falls back to every registered user (legacy behaviour).
 */
let _cachedTesterId = null;
async function getTesterUserId() {
  if (_cachedTesterId) return _cachedTesterId;
  try {
    const { data } = await supabaseAdmin
      .from('user_master')
      .select('user_id')
      .eq('email', 'tester@example.com')
      .maybeSingle();
    if (data?.user_id) _cachedTesterId = data.user_id;
  } catch (_) {}
  return _cachedTesterId;
}

async function saveInAppNotifications(title, body, type, userIds) {
  try {
    if (isAcpAlertNotification(type)) return;

    let ids = userIds ? [...userIds] : null;
    if (!ids) {
      const { data: rows, error } = await supabaseAdmin
        .from('user_fcm_tokens')
        .select('user_id');
      if (error) {
        console.error("❌ Failed to fetch users for notifications:", error.message);
        return;
      }
      ids = [...new Set((rows || []).map((r) => r.user_id).filter((u) => u != null))];
    }
    // During testing phase, ensure tester@example.com receives in-app notifications
    const testerId = await getTesterUserId();
    if (testerId && ids && !ids.includes(testerId)) {
      ids.push(testerId);
    }
    if (!ids || ids.length === 0) return;

    const cutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const { data: recent, error: recentError } = await supabaseAdmin
      .from('user_notifications')
      .select('user_id')
      .in('user_id', ids)
      .eq('title', title)
      .eq('message', body)
      .eq('type', type)
      .gte('created_at', cutoff);
    if (recentError) throw recentError;

    const recentIds = new Set((recent || []).map((row) => row.user_id));
    const freshIds = ids.filter((uid) => !recentIds.has(uid));
    if (freshIds.length === 0) return;

    const inserts = freshIds.map((uid) => ({
      user_id: uid,
      title,
      message: body,
      type,
      is_read: false,
    }));
    const { error: insErr } = await supabaseAdmin
      .from('user_notifications')
      .insert(inserts);
    if (insErr) console.error("❌ Failed to save in-app notifications:", insErr.message);
  } catch (err) {
    console.error("❌ saveInAppNotifications error:", err.message);
  }
}

/**
 * Backwards-compatible entry point used by controllers that only write in-app
 * rows (e.g. brake binding). Scopes by module when `type` maps to one.
 */
async function saveInAppNotificationForAllUsers(title, body, type, scope = {}) {
  try {
    if (isAcpAlertNotification(type, {}, scope)) return;

    const moduleKey = scope.module || resolveModuleKey(type, {});
    const location = scope.location || null;
    const { tokens, userIds } = await resolveRecipients(moduleKey, location);
    await saveInAppNotifications(title, body, type, userIds);

    // Push channel (FCM)
    await Promise.allSettled(tokens.map((token) => sendPushNotification(token, title, body, { type, ...scope })));

    // Email channel (Brevo) — only for allow-listed alert types, throttled.
    // When a location is known, email only users whose data scope matches it.
    await emailService.sendAlertEmails(userIds, title, body, type, { location });

    // SMS channel — location-scoped, severity-based recipient filtering.
    const severity = (scope && scope.severity) ? String(scope.severity).toLowerCase() : 'warning';
    if (location && shouldSendSmsForAlert(type, scope, severity)) {
      try {
        const smsMessage = buildDltSmsMessage(title, { ...scope, type });
        const dedupKey = `${type}_${location}_${scope.coach_no || ''}_${scope.fault_name || ''}`;
        await smsAlertService.sendLocationAlert(location, severity, smsMessage, DLT_TEMPLATE_ID, null, dedupKey);
      } catch (smsErr) {
        console.error('❌ SMS alert error:', smsErr.message);
      }
    }
    } catch (err) {
      console.error("ERR", err.message);
    }
}

module.exports = {
  sendPushNotification,
  broadcastPushNotification,
  saveInAppNotificationForAllUsers,
  saveInAppNotifications,
  resolveRecipients,
  DLT_TEMPLATE_ID,
  DLT_CONTENT_TEMPLATE,
  buildDltSmsMessage,
  UNREGISTERED_LOCATION,
};

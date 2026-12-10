// Corrected ACP logic, same as the backend's src/services/acpAlertWatcher.js:
// the device count is latched, so an alert is raised only when a coach's count
// RISES; the first reading of each coach only sets its baseline.
import { supabaseAcp, fetchAllRows } from './supabaseClients';
import { ist } from './time';

const BLOCKED_COACHES = new Set(['205063']);

function techNo(r) {
  return String(r.technical_id || (r.asset_name || '').split(' ')[1] || '');
}

export function analyzeAcp(rows) {
  const byAsset = new Map();
  for (const r of rows) {
    const key = r.asset_id || r.device_id || r.asset_name;
    if (!key) continue;
    if (!byAsset.has(key)) byAsset.set(key, []);
    byAsset.get(key).push(r);
  }

  const incidents = [];
  const coaches = [];
  for (const arr of byAsset.values()) {
    const blocked = BLOCKED_COACHES.has(techNo(arr[0]));
    let prev = null;
    let seq = 0;
    let metrics = 0;
    for (const r of arr) {
      if (r.msg_type && String(r.msg_type).toUpperCase() !== 'METRICS') continue;
      if (r.count_value == null) continue;
      metrics++;
      const cnt = Number(r.count_value) || 0;
      if (!blocked && prev !== null && cnt > 0 && cnt > prev) {
        seq++;
        incidents.push({
          type: 'ACP Chain Pull', startId: r.id, endId: r.id, start: r.created_at, end: r.created_at,
          time: ist(r.created_at, false), endTime: ist(r.created_at, false), duration_s: null,
          coach: r.coach_no, techId: techNo(r), deviceId: r.device_id, seq,
          detail: `Coach ${r.coach_no} (${techNo(r)}) - alert #${seq} for this coach in range`,
        });
      }
      prev = cnt;
    }
    coaches.push({ coach: arr[0].coach_no, techId: techNo(arr[0]), deviceId: arr[0].device_id, readings: metrics, alerts: seq, blocked });
  }
  incidents.sort((a, b) => a.start.localeCompare(b.start));
  coaches.sort((a, b) => b.alerts - a.alerts || String(a.coach).localeCompare(String(b.coach)));

  return {
    readings: rows.length,
    firstReading: rows.length ? ist(rows[0].created_at, false) : null,
    lastReading: rows.length ? ist(rows[rows.length - 1].created_at, false) : null,
    counts: {
      chainPullAlerts: incidents.length,
      coachesTriggered: coaches.filter((x) => x.alerts > 0).length,
      coachesMonitored: coaches.length,
    },
    coaches,
    incidents,
    timeseries: null,
  };
}

export async function acpReport(train, fromIso, toIso) {
  const { rows, capped } = await fetchAllRows(supabaseAcp(), 'railway_acp_data',
    'id,created_at,loc_name,asset_id,asset_name,coach_no,technical_id,device_id,count_value,msg_type',
    'created_at', fromIso, toIso, (q) => q.eq('loc_name', train));
  return { ...analyzeAcp(rows), capped };
}

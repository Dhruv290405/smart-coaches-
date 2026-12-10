// The HAMS master unit on the coach relays several axle-box sensors (device_id
// HAMS003, HAMS008, ...). Readings from different sensors are interleaved, so
// events are worked out per sensor.
import { supabaseOld, fetchAllRows } from './supabaseClients';
import { ist, ms } from './time';

const EPISODE_GAP_MS = 3600e3;

function level(state) {
  if (!state || state === 'Normal') return 'Normal';
  return state === 'Increasing' ? 'Warning' : 'Critical';
}

export function analyzeHotAxle(rows) {
  const bySensor = new Map();
  for (const r of rows) {
    const k = r.device_id || 'unknown';
    if (!bySensor.has(k)) bySensor.set(k, []);
    bySensor.get(k).push(r);
  }

  const incidents = [];
  const sensors = [];
  for (const [sensor, list] of bySensor) {
    let cur = null;
    let prevTs = null;
    const close = () => { if (cur) { incidents.push(cur); cur = null; } };
    for (const r of list) {
      const lv = level(r.temp_state);
      const t = ms(r.created_at);
      if (cur && (lv !== cur.level || t - prevTs > EPISODE_GAP_MS)) close();
      if (lv !== 'Normal') {
        if (!cur) cur = { sensor, level: lv, state: r.temp_state, startId: r.id, start: r.created_at, peak: Number(r.temperature), readings: 0 };
        cur.endId = r.id;
        cur.end = r.created_at;
        cur.peak = Math.max(cur.peak, Number(r.temperature));
        cur.readings++;
      }
      prevTs = t;
    }
    close();
    const temps = list.map((r) => Number(r.temperature)).filter(Number.isFinite);
    sensors.push({
      sensor,
      readings: list.length,
      minTemp: temps.length ? Math.min(...temps) : null,
      maxTemp: temps.length ? Math.max(...temps) : null,
      warnings: incidents.filter((x) => x.sensor === sensor && x.level === 'Warning').length,
      critical: incidents.filter((x) => x.sensor === sensor && x.level === 'Critical').length,
      firstReading: ist(list[0].created_at, false),
      lastReading: ist(list[list.length - 1].created_at, false),
    });
  }
  incidents.sort((a, b) => a.start.localeCompare(b.start));
  sensors.sort((a, b) => b.readings - a.readings);

  const temps = rows.map((r) => Number(r.temperature)).filter(Number.isFinite);
  const step = Math.max(1, Math.ceil(rows.length / 3000));

  return {
    readings: rows.length,
    firstReading: rows.length ? ist(rows[0].created_at, false) : null,
    lastReading: rows.length ? ist(rows[rows.length - 1].created_at, false) : null,
    counts: {
      criticalAlerts: incidents.filter((x) => x.level === 'Critical').length,
      warningEpisodes: incidents.filter((x) => x.level === 'Warning').length,
      normalReadings: rows.filter((r) => level(r.temp_state) === 'Normal').length,
      maxTemp: temps.length ? Math.max(...temps) : null,
    },
    sensors,
    incidents: incidents.map((x) => ({
      type: x.level === 'Critical' ? `Hot Axle - ${x.state}` : 'Temperature Increasing (Warning)',
      startId: x.startId, endId: x.endId, start: x.start, end: x.end,
      time: ist(x.start, false), endTime: ist(x.end, false),
      duration_s: Math.round((ms(x.end) - ms(x.start)) / 1000),
      detail: `Sensor ${x.sensor}: peak ${x.peak} C over ${x.readings} reading${x.readings > 1 ? 's' : ''}`,
    })),
    sensorKeys: sensors.map((s) => s.sensor),
    timeseries: rows.filter((_, i) => i % step === 0).map((r) => ({ time: ist(r.created_at, false), [r.device_id || 'unknown']: Number(r.temperature) })),
  };
}

// Readings of one master unit, or of one axle sensor on it. Rows without a
// temperature (AWS IoT console test messages) are left out.
export function hotAxleFilter(device) {
  return (q) => {
    let r = q.eq('master_id', device.master).not('temperature', 'is', null);
    if (device.sensor) r = r.eq('device_id', device.sensor);
    return r;
  };
}

export async function hotAxleReport(device, fromIso, toIso) {
  const { rows, capped } = await fetchAllRows(supabaseOld(), 'hams_data', 'id,created_at,device_id,temperature,temp_state,status,battery_status', 'created_at', fromIso, toIso, hotAxleFilter(device));
  return { ...analyzeHotAxle(rows), capped };
}

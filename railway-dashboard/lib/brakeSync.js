// Brings one device's pre-computed brake results up to date, day by day.
// Each day is analysed with 6 hours of readings before and after it, and keeps
// only incidents that start on that day - so an incident that crosses midnight
// is counted once, with its full duration.
import { supabaseOld, countRows } from './supabaseClients';
import { loadBrakeCache, saveBrakeCache } from './brakeCache';
import { fetchWindow, analyzeWindow, nextDay, dayStartMs, dayEndMs } from './brakeBinding';

function istTodayDate() {
  return new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
}

async function firstDay(deviceId) {
  const { data, error } = await supabaseOld().from('bpc_pressure').select('timestamp').eq('device_id', deviceId).order('timestamp', { ascending: true }).limit(1);
  if (error) throw new Error(error.message);
  return data && data.length ? String(data[0].timestamp).slice(0, 10) : null;
}

// Options: full (rebuild from the first reading), deadline (ms timestamp to stop by).
export async function syncBrakeDevice(deviceId, { full = false, deadline = Infinity } = {}) {
  const today = istTodayDate();
  let cache = full ? null : await loadBrakeCache(deviceId);
  if (!cache) {
    const start = await firstDay(deviceId);
    cache = { device: deviceId, syncedThrough: start || today, syncedAt: null, days: {}, incidents: [] };
  }

  let d = cache.syncedThrough;
  let processed = 0;
  // only days before today are final; today stays live
  while (d < today && Date.now() < deadline) {
    const keepFrom = dayStartMs(d);
    const keepTo = dayEndMs(d);
    const n = await countRows(supabaseOld(), 'bpc_pressure', (q) => q.eq('device_id', deviceId).gte('timestamp', new Date(keepFrom).toISOString()).lte('timestamp', new Date(keepTo).toISOString()));
    delete cache.days[d];
    cache.incidents = cache.incidents.filter((x) => String(x.start).slice(0, 10) !== d);
    if (n > 0) {
      const { rows, capped } = await fetchWindow(deviceId, keepFrom, keepTo, 400000);
      if (capped) throw new Error(`${deviceId} ${d}: too many readings in one day window`);
      const w = analyzeWindow(rows, keepFrom, keepTo);
      if (w.days[d]) cache.days[d] = w.days[d];
      cache.incidents.push(...w.incidents);
    }
    d = nextDay(d);
    processed++;
  }
  cache.syncedThrough = d;
  cache.syncedAt = new Date().toISOString();
  const bytes = await saveBrakeCache(cache);
  return { device: deviceId, processedDays: processed, syncedThrough: d, upToDate: d >= today, incidents: cache.incidents.length, daysWithData: Object.keys(cache.days).length, bytes };
}

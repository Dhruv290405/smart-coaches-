// Pre-computed brake binding results, one JSON per device, kept in a private
// Supabase Storage bucket in the same project as bpc_pressure (Project 2).
// Shape: { device, syncedThrough: 'YYYY-MM-DD', syncedAt, days: {date: aggregates}, incidents: [...] }
// Every day before syncedThrough is final; later days are computed live.
import { supabaseOld } from './supabaseClients';

export const BUCKET = 'dashboard-cache';
const objectPath = (deviceId) => `brake/${deviceId}.json`;

// Older cached files used the label "DV BC Defect" before it was renamed to
// "Delayed BC Read" - the same alert, only the display text changed.
const LABEL_RENAMES = { 'DV BC Defect': 'Delayed BC Read' };

export async function loadBrakeCache(deviceId) {
  const { data, error } = await supabaseOld().storage.from(BUCKET).download(objectPath(deviceId));
  if (error || !data) return null;
  try {
    const cache = JSON.parse(await data.text());
    if (Array.isArray(cache.incidents)) {
      for (const x of cache.incidents) if (LABEL_RENAMES[x.type]) x.type = LABEL_RENAMES[x.type];
    }
    return cache;
  } catch {
    return null;
  }
}

export async function saveBrakeCache(cache) {
  const s = supabaseOld().storage;
  const body = JSON.stringify(cache);
  let { error } = await s.from(BUCKET).upload(objectPath(cache.device), body, { upsert: true, contentType: 'application/json' });
  if (error && /bucket/i.test(error.message || '')) {
    const created = await s.createBucket(BUCKET, { public: false });
    if (created.error && !/exist/i.test(created.error.message || '')) throw new Error(`createBucket: ${created.error.message}`);
    ({ error } = await s.from(BUCKET).upload(objectPath(cache.device), body, { upsert: true, contentType: 'application/json' }));
  }
  if (error) throw new Error(`upload ${cache.device}: ${error.message}`);
  return body.length;
}

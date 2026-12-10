// Corrected bad odour logic (backend src/utils/odourIndex.js): Critical when
// VOC index >= 250; one alert per transition into Critical, cleared when VOC
// falls back below 250. A device sends a reading every ~5 s (~5,500 a day), so
// instead of downloading every reading this fetches only the Critical readings
// plus exact counts, and checks the database for a non-Critical reading between
// consecutive Critical ones - the same episodes as walking every reading in order.
import { supabaseAcp, fetchAllRows, countRows, pool } from './supabaseClients';
import { ist, ms } from './time';

const TABLE = 'bad_odour_data';
const VOC_CRITICAL = 250;
const CADENCE_GAP_MS = 6000; // readings ~5 s apart: a gap this small has no reading in between

function hygieneScore(v) {
  if (v >= 500) return 15;
  if (v >= 250) return 15 + ((500 - v) / 250) * 5;
  if (v >= 200) return 20 + ((250 - v) / 50) * 10;
  if (v >= 100) return 30 + ((200 - v) / 100) * 10;
  if (v >= 95) return 40 + ((100 - v) / 5) * 40;
  if (v >= 60) return 80 + ((95 - v) / 35) * 20;
  return 100;
}

export async function badOdourReport(deviceId, fromIso, toIso, days) {
  const c = supabaseAcp();
  const base = (q) => q.eq('device_ID', deviceId).gte('timestamp', fromIso).lte('timestamp', toIso);

  const [readings, nh3Over, ch4Over, h2sOver, first, last, crit] = await Promise.all([
    countRows(c, TABLE, base),
    countRows(c, TABLE, (q) => base(q).gt('nh3_ppm', 10)),
    countRows(c, TABLE, (q) => base(q).gt('methane_ppm', 15)),
    countRows(c, TABLE, (q) => base(q).gt('h2s_ppm', 5)),
    base(c.from(TABLE).select('timestamp')).order('timestamp', { ascending: true }).limit(1),
    base(c.from(TABLE).select('timestamp')).order('timestamp', { ascending: false }).limit(1),
    fetchAllRows(c, TABLE, 'id,timestamp,voc_index,nh3_ppm,methane_ppm,h2s_ppm', 'timestamp', fromIso, toIso,
      (q) => q.eq('device_ID', deviceId).gte('voc_index', VOC_CRITICAL)),
  ]);

  const C = crit.rows;
  const breaks = new Set();
  const checks = [];
  for (let i = 1; i < C.length; i++) {
    if (ms(C[i].timestamp) - ms(C[i - 1].timestamp) > CADENCE_GAP_MS) checks.push(i);
  }
  await pool(checks.map((i) => async () => {
    const { data, error } = await c.from(TABLE).select('id')
      .eq('device_ID', deviceId)
      .gt('timestamp', C[i - 1].timestamp).lt('timestamp', C[i].timestamp)
      .or(`voc_index.lt.${VOC_CRITICAL},voc_index.is.null`)
      .limit(1);
    if (error) throw new Error(`${TABLE}: ${error.message}`);
    if (data && data.length) breaks.add(i);
  }), 10);

  const incidents = [];
  let cur = null;
  C.forEach((r, i) => {
    if (i === 0 || breaks.has(i)) {
      if (cur) incidents.push(cur);
      cur = { type: 'Bad Odour Critical', startId: r.id, endId: r.id, start: r.timestamp, end: r.timestamp, peakVoc: Number(r.voc_index), criticalReadings: 0, gases: new Set() };
    }
    cur.endId = r.id;
    cur.end = r.timestamp;
    cur.peakVoc = Math.max(cur.peakVoc, Number(r.voc_index));
    cur.criticalReadings++;
    if (Number(r.nh3_ppm) > 10) cur.gases.add('NH3');
    if (Number(r.methane_ppm) > 15) cur.gases.add('CH4');
    if (Number(r.h2s_ppm) > 5) cur.gases.add('H2S');
  });
  if (cur) incidents.push(cur);

  // chart: highest VOC in each time bucket (empty buckets = device offline)
  const nb = Math.max(20, Math.min(160, days * 4));
  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  const edges = Array.from({ length: nb + 1 }, (_, i) => new Date(a + ((b - a) * i) / nb).toISOString());
  const buckets = await pool(edges.slice(0, nb).map((e, i) => async () => {
    const { data, error } = await c.from(TABLE).select('timestamp,voc_index')
      .eq('device_ID', deviceId).gte('timestamp', e).lt('timestamp', edges[i + 1])
      .order('voc_index', { ascending: false }).limit(1);
    if (error) throw new Error(`${TABLE}: ${error.message}`);
    return { time: ist(e, false), voc: data && data.length ? Number(data[0].voc_index) : null };
  }), 10);

  return {
    readings,
    criticalReadings: crit.total,
    firstReading: first.data && first.data.length ? ist(first.data[0].timestamp, false) : null,
    lastReading: last.data && last.data.length ? ist(last.data[0].timestamp, false) : null,
    counts: { criticalEpisodes: incidents.length, nh3Over, ch4Over, h2sOver },
    stats: { maxVoc: incidents.length ? Math.max(...incidents.map((x) => x.peakVoc)) : null },
    incidents: incidents.map((x) => ({
      type: x.type, startId: x.startId, endId: x.endId, start: x.start, end: x.end,
      time: ist(x.start, false), endTime: ist(x.end, false),
      duration_s: Math.round((ms(x.end) - ms(x.start)) / 1000),
      peakVoc: x.peakVoc,
      detail: `Peak VOC ${x.peakVoc} (Hygiene ${Math.round(hygieneScore(x.peakVoc) * 100) / 100}%), ${x.criticalReadings} critical readings${x.gases.size ? `, ${[...x.gases].join('/')} over limit` : ''}`,
    })),
    timeseries: buckets,
    capped: crit.capped,
  };
}

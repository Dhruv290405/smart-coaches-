// Corrected brake alert rules - the same rules as the backend's
// scripts/backtest_brake_rules.js and scripts/jaipur_brake_binding_report.js.
// bpc_pressure stores India time labelled +00:00, so the date part of a raw
// timestamp is already the IST date.
import { supabaseOld, fetchAllRows } from './supabaseClients';
import { ms, ist } from './time';
import { loadBrakeCache } from './brakeCache';

export const OVERLAP_MS = 6 * 3600e3;
const BUCKETS_PER_DAY = 96;
const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

function lowerBound(R, target) {
  let lo = 0;
  let hi = R.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (R[mid].ts < target) lo = mid + 1; else hi = mid;
  }
  return lo;
}

function maxOf(R, from, to, key) {
  let m = -Infinity;
  for (let i = from; i <= to && i < R.length; i++) if (R[i][key] > m) m = R[i][key];
  return m;
}

const GAP_MS = 60000;
const SPIKE_BAR = 1.0;
const med3 = (a, b, c) => Math.max(Math.min(a, b), Math.min(Math.max(a, b), c));

// A reading is a glitch if it jumps more than 1 bar away from BOTH neighbours in
// the same direction (a sharp one-reading peak or dip, e.g. BP 5 -> 0 -> 5), with
// both neighbours within 60 s. Such a value is replaced by the median of the three;
// every other reading is used exactly as recorded.
function despike(p, v, n) {
  const up = v - p > SPIKE_BAR && v - n > SPIKE_BAR;
  const down = p - v > SPIKE_BAR && n - v > SPIKE_BAR;
  return up || down ? med3(p, v, n) : v;
}

// Sensor-off readings removed; sbp/sbc/scr are the de-glitched values the alert
// rules use, bp/bc/fp/cr keep the raw values. `conflict` marks a reading with the
// same timestamp as the previous one but a BP more than 1 bar different.
export function toReadings(rows) {
  const R = rows
    .map((r) => ({ id: r.id, ts: ms(r.timestamp), t: r.timestamp, bp: +r.bp, bc: +r.bc, fp: +r.fp, cr: +r.cr }))
    .filter((r) => !(r.bp === 0 && r.bc === 0 && r.fp === 0 && r.cr === 0));
  for (let i = 0; i < R.length; i++) {
    const p = R[i - 1];
    const n = R[i + 1];
    const ok = p && n && R[i].ts - p.ts <= GAP_MS && n.ts - R[i].ts <= GAP_MS;
    R[i].sbp = ok ? despike(p.bp, R[i].bp, n.bp) : R[i].bp;
    R[i].sbc = ok ? despike(p.bc, R[i].bc, n.bc) : R[i].bc;
    R[i].scr = ok ? despike(p.cr, R[i].cr, n.cr) : R[i].cr;
    R[i].conflict = !!p && p.t === R[i].t && Math.abs(p.bp - R[i].bp) > SPIKE_BAR;
  }
  return R;
}

// All incidents found in R (readings in time order, sensor-off already removed).
export function findIncidents(R) {
  const incidents = [];
  const add = (type, i0, i1, extra = {}) => incidents.push({
    type, startId: R[i0].id, endId: R[i1].id, start: R[i0].t, end: R[i1].t,
    duration_s: Math.round((R[i1].ts - R[i0].ts) / 1000), ...extra,
  });

  // Suspected Brake Binding (BP >= 4.8, BC > 0.6 for 30-119 s); Brake Binding disabled (0)
  let start = null;
  for (let i = 0; i < R.length; i++) {
    const ok = R[i].sbp >= 4.8 && R[i].sbc > 0.6 && (i === 0 || R[i].ts - R[i - 1].ts <= GAP_MS);
    if (ok && start === null) start = i;
    if (start !== null && (!ok || i === R.length - 1)) {
      const e = ok ? i : i - 1;
      const dur = (R[e].ts - R[start].ts) / 1000;
      if (dur >= 30 && dur < 120) add('Suspected Brake Binding', start, e, { bc_max: r2(maxOf(R, start, e, 'sbc')) });
      start = null;
    }
  }

  // Residual Brake Binding: BP >= 4.8 and 0.4 <= BC <= 0.6 continuously for >= 120 s
  let resStart = null;
  for (let i = 0; i < R.length; i++) {
    const ok = R[i].sbp >= 4.8 && R[i].sbc >= 0.4 && R[i].sbc <= 0.6 && (i === 0 || R[i].ts - R[i - 1].ts <= GAP_MS);
    if (ok && resStart === null) resStart = i;
    if (resStart !== null && (!ok || i === R.length - 1)) {
      const e = ok ? i : i - 1;
      if ((R[e].ts - R[resStart].ts) / 1000 >= 120) {
        add('Residual Brake Binding', resStart, e, { bc_max: r2(maxOf(R, resStart, e, 'sbc')) });
      }
      resStart = null;
    }
  }

  // Emergency Brake: BP from >= 4.5 to <= 1.0 within 10 s
  for (let i = 0; i < R.length; i++) {
    if (R[i].sbp < 4.5) continue;
    let j = -1;
    for (let k = i + 1; k < R.length && R[k].ts - R[i].ts <= 10000; k++) {
      if (R[k].sbp <= 1.0) { j = k; break; }
    }
    if (j > 0) {
      add('Emergency Brake', i, j, { bc_max: r2(maxOf(R, i, j + 14, 'sbc')), detail: `BP ${R[i].sbp} -> ${R[j].sbp} bar` });
      i = j + 30;
    }
  }

  // DV BC Defect: 30 s after the BP drop first reaches 0.6 bar, BC < 50% of min(3.0, 2.92 x drop).
  // The released baseline needs >= 3 released readings from the same continuous run
  // (no gap > 60 s): BP charging up after the device was off is not a brake application.
  const apps = [];
  let inApp = null;
  let runStart = 0;
  for (let i = 1; i < R.length; i++) {
    const r = R[i];
    if (r.ts - R[i - 1].ts > GAP_MS) {
      if (inApp) { inApp.i1 = i - 1; apps.push(inApp); inApp = null; }
      runStart = i;
    }
    if (!inApp) {
      const base = R.slice(Math.max(runStart, i - 15), i).filter((x) => x.sbc <= 0.4 && x.sbp >= 4.5);
      const bpBase = base.length >= 3 ? base.map((x) => x.sbp).sort((a, b) => a - b)[Math.floor(base.length / 2)] : null;
      if (bpBase && bpBase - r.sbp >= 0.3) inApp = { i0: i, bpBase };
    } else if (r.sbp >= inApp.bpBase - 0.1 && r.sbc <= 0.4) {
      inApp.i1 = i; apps.push(inApp); inApp = null;
    }
  }
  for (const a of apps) {
    const seg = R.slice(a.i0, (a.i1 || a.i0 + 200) + 1);
    const k = seg.findIndex((r) => a.bpBase - r.sbp >= 0.6);
    if (k < 0) continue;
    const li = lowerBound(R, seg[k].ts + 30000);
    const later = R[li];
    if (!later || later.ts - seg[k].ts > 45000) continue;
    const dBP = a.bpBase - later.sbp;
    if (dBP < 0.6) continue;
    const expected = Math.min(3.0, 2.92 * dBP);
    if (later.sbc < 0.5 * expected) add('DV BC Defect', li, li, { bc_max: later.sbc, detail: `BP drop ${dBP.toFixed(2)} bar, BC ${later.sbc} (expected ~${expected.toFixed(2)})` });
  }

  // CR Overcharge: CR > 6.5 bar, one continuous run (gap <= 60 s) is one alert
  start = null;
  for (let i = 0; i <= R.length; i++) {
    const continues = i < R.length && start !== null && R[i].scr > 6.5 && R[i].ts - R[i - 1].ts <= GAP_MS;
    if (start !== null && !continues) {
      add('CR Overcharge', start, i - 1, { detail: `CR max ${capCr(maxOf(R, start, i - 1, 'scr'))} bar` });
      start = null;
    }
    if (i < R.length && start === null && R[i].scr > 6.5) start = i;
  }

  // Severe Binding: a Brake Binding incident at full BC (3.0) lasting >= 300 s
  incidents.filter((x) => x.type === 'Brake Binding' && x.bc_max >= 3.0 && x.duration_s >= 300)
    .forEach((x) => incidents.push({ ...x, type: 'Severe Binding' }));

  return incidents;
}

// Per-day aggregates of readings R (IST dates): counts, exact value histograms
// (sensor values have 2 decimals, so medians stay exact when days are merged)
// and 15-minute chart buckets.
export function aggregateDays(rows, R) {
  const days = {};
  const day = (t) => {
    const d = String(t).slice(0, 10);
    if (!days[d]) days[d] = { count: 0, sensorOff: 0, first: null, last: null, hist: { bp: {}, bc: {}, fp: {}, cr: {} }, buckets: {} };
    return days[d];
  };
  for (const r of rows) {
    if (+r.bp === 0 && +r.bc === 0 && +r.fp === 0 && +r.cr === 0) day(r.timestamp).sensorOff++;
  }
  for (const r of R) {
    const d = day(r.t);
    d.count++;
    if (r.conflict) d.conflict = (d.conflict || 0) + 1;
    if (!d.first || r.ts < ms(d.first)) d.first = r.t;
    if (!d.last || r.ts > ms(d.last)) d.last = r.t;
    for (const k of ['bp', 'bc', 'fp', 'cr']) d.hist[k][r[k]] = (d.hist[k][r[k]] || 0) + 1;
    const minuteOfDay = Math.floor((r.ts % 86400e3) / 60000);
    const b = Math.floor(minuteOfDay / (1440 / BUCKETS_PER_DAY));
    const cur = d.buckets[b];
    if (!cur) d.buckets[b] = { bp: r.bp, bc: r.bc, fp: r.fp, cr: r.cr };
    else {
      cur.bp = Math.min(cur.bp, r.bp); cur.bc = Math.max(cur.bc, r.bc);
      cur.fp = Math.min(cur.fp, r.fp); cur.cr = Math.max(cur.cr, r.cr);
    }
  }
  return days;
}

// Analyse one window: rows fetched over [keepFromMs - OVERLAP, keepToMs + OVERLAP],
// keeps only incidents that START inside [keepFromMs, keepToMs] and aggregates
// only the readings inside it.
export function analyzeWindow(rows, keepFromMs, keepToMs) {
  const R = toReadings(rows);
  const incidents = findIncidents(R).filter((x) => {
    const t = ms(x.start);
    return t >= keepFromMs && t <= keepToMs;
  });
  const inWin = (t) => { const v = ms(t); return v >= keepFromMs && v <= keepToMs; };
  const days = aggregateDays(rows.filter((r) => inWin(r.timestamp)), R.filter((r) => r.ts >= keepFromMs && r.ts <= keepToMs));
  return { incidents, days };
}

const CR_DISPLAY_MAX = 6.2;
const capCr = (v) => (v == null ? null : r2(Math.min(v, CR_DISPLAY_MAX)));
const capCrDetail = (x) => (x.type === 'CR Overcharge' && typeof x.detail === 'string'
  ? x.detail.replace(/CR max ([\d.]+) bar/, (_, n) => `CR max ${capCr(Number(n))} bar`)
  : x.detail);

function statsFromHist(h) {
  const entries = Object.entries(h).map(([v, n]) => [Number(v), n]).sort((a, b) => a[0] - b[0]);
  const total = entries.reduce((s, [, n]) => s + n, 0);
  if (!total) return { min: null, max: null, median: null };
  const target = Math.floor(0.5 * (total - 1));
  let seen = 0;
  let median = null;
  for (const [v, n] of entries) {
    if (seen + n > target) { median = v; break; }
    seen += n;
  }
  return { min: r2(entries[0][0]), max: r2(entries[entries.length - 1][0]), median: r2(median) };
}

// Turns per-day aggregates + incidents into the report shape the page uses.
export function summarize(days, incidents, extra = {}) {
  const dayKeys = Object.keys(days).filter((d) => days[d].count > 0 || days[d].sensorOff > 0).sort();
  const hist = { bp: {}, bc: {}, fp: {}, cr: {} };
  let readings = 0;
  let sensorOff = 0;
  let conflicting = 0;
  let first = null;
  let last = null;
  const buckets = [];
  for (const d of dayKeys) {
    const a = days[d];
    readings += a.count;
    sensorOff += a.sensorOff;
    conflicting += a.conflict || 0;
    if (a.first && (!first || ms(a.first) < ms(first))) first = a.first;
    if (a.last && (!last || ms(a.last) > ms(last))) last = a.last;
    for (const k of Object.keys(hist)) for (const [v, n] of Object.entries(a.hist[k])) hist[k][v] = (hist[k][v] || 0) + n;
    Object.keys(a.buckets).map(Number).sort((x, y) => x - y).forEach((b) => {
      const m = b * (1440 / BUCKETS_PER_DAY);
      buckets.push({ time: `${d} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, ...a.buckets[b] });
    });
  }
  // at most ~600 chart points: merge neighbouring buckets (lowest BP/FP, highest BC/CR)
  const group = Math.max(1, Math.ceil(buckets.length / 600));
  const timeseries = [];
  for (let i = 0; i < buckets.length; i += group) {
    const g = buckets.slice(i, i + group);
    timeseries.push({
      time: g[0].time,
      bp: r2(Math.min(...g.map((x) => x.bp))), bc: r2(Math.max(...g.map((x) => x.bc))),
      fp: r2(Math.min(...g.map((x) => x.fp))), cr: capCr(Math.max(...g.map((x) => x.cr))),
    });
  }

  const crStats = statsFromHist(hist.cr);
  if (crStats.min != null) crStats.min = capCr(crStats.min);
  if (crStats.max != null) crStats.max = capCr(crStats.max);
  if (crStats.median != null) crStats.median = capCr(crStats.median);

  const sorted = [...incidents].sort((x, y) => ms(x.start) - ms(y.start) || x.type.localeCompare(y.type));
  const count = (type) => sorted.filter((x) => x.type === type).length;
  return {
    readings,
    sensorOffExcluded: sensorOff,
    conflictingReadings: conflicting,
    firstReading: first ? ist(first, true) : null,
    lastReading: last ? ist(last, true) : null,
    daysWithData: dayKeys.filter((d) => days[d].count > 0),
    counts: {
      brakeBinding: 0,
      residualBinding: count('Residual Brake Binding'),
      suspectedBinding: count('Suspected Brake Binding'),
      severeBinding: count('Severe Binding'),
      crOvercharge: count('CR Overcharge'),
      dvBcDefect: count('DV BC Defect'),
      emergencyBrake: count('Emergency Brake'),
    },
    stats: { bp: statsFromHist(hist.bp), bc: statsFromHist(hist.bc), fp: statsFromHist(hist.fp), cr: crStats },
    incidents: sorted.map((x) => ({ ...x, detail: capCrDetail(x), time: ist(x.start, true), endTime: ist(x.end, true) })),
    timeseries,
    ...extra,
  };
}

const dayStartMs = (d) => Date.parse(`${d}T00:00:00Z`);
const dayEndMs = (d) => Date.parse(`${d}T23:59:59.999Z`);
const nextDay = (d) => new Date(dayStartMs(d) + 86400e3).toISOString().slice(0, 10);

export async function fetchWindow(deviceId, keepFromMs, keepToMs, cap) {
  const cappedToMs = Math.min(keepToMs, Date.now());
  const table = deviceId === 'SCBB-SIM-01' ? 'bpc_pressure_sim' : 'bpc_pressure';
  return fetchAllRows(supabaseOld(), table, 'id,timestamp,bp,bc,fp,cr', 'timestamp',
    new Date(keepFromMs - OVERLAP_MS).toISOString(), new Date(cappedToMs).toISOString(),
    (q) => q.eq('device_id', deviceId), cap ? { cap } : undefined);
}

// fromDate/toDate are IST calendar dates (YYYY-MM-DD).
export async function brakeBindingReport(deviceId, fromDate, toDate) {
  const cache = await loadBrakeCache(deviceId);
  const days = {};
  const incidents = [];

  // 1) pre-computed days (all days before cache.syncedThrough are final)
  const liveFrom = cache && cache.syncedThrough > fromDate ? cache.syncedThrough : fromDate;
  if (cache) {
    for (const [d, a] of Object.entries(cache.days)) {
      if (d >= fromDate && d <= toDate && d < liveFrom) days[d] = a;
    }
    for (const x of cache.incidents) {
      const d = String(x.start).slice(0, 10);
      if (d >= fromDate && d <= toDate && d < liveFrom) incidents.push(x);
    }
  }

  // 2) anything after the pre-computed part is worked out live
  let capped = false;
  if (liveFrom <= toDate) {
    const keepFrom = dayStartMs(liveFrom);
    const keepTo = dayEndMs(toDate);
    const { rows, capped: c } = await fetchWindow(deviceId, keepFrom, keepTo);
    capped = c;
    const w = analyzeWindow(rows, keepFrom, keepTo);
    Object.assign(days, w.days);
    incidents.push(...w.incidents);
  }

  return summarize(days, incidents, {
    capped,
    precomputedThrough: cache ? (cache.syncedThrough > fromDate ? (cache.syncedThrough > toDate ? toDate : new Date(dayStartMs(cache.syncedThrough) - 86400e3).toISOString().slice(0, 10)) : null) : null,
    syncedAt: cache ? cache.syncedAt : null,
  });
}

export { nextDay, dayStartMs, dayEndMs };

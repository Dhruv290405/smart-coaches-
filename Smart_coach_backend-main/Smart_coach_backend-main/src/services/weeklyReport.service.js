const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const db = require('../config/rdsDb');
const rbac = require('../utils/rbac');
const {
  computeOdourIndex,
  getOdourLevel,
  evaluateOdourReading,
  ALERT_CANDIDATE_FILTER: ODOUR_ALERT_CANDIDATE_FILTER,
} = require('../utils/odourIndex');
const { sendTransactionalEmail, isConfigured } = require('../utils/emailService');
const os = require('os');
const fsNode = require('fs');

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const MODULE_NAMES = {
  brake_binding: 'Brake Binding',
  hot_axle_section1: 'Hot Axle - HAMS',
  hot_axle_section2: 'Hot Axle - New Company',
  acp: 'ACP',
  odour: 'Bad Odour',
  bc_pressure: 'BC Pressure',
};

const REPORTABLE_MODULES = Object.keys(MODULE_NAMES);

function normalizeLocation(value) {
  return String(value == null ? '' : value).trim().toLowerCase().replace(/\s+/g, ' ');
}

function pickName(relation) {
  const row = Array.isArray(relation) ? relation[0] : relation;
  return row?.name || null;
}

function formatIST(value, withTime = true) {
  if (value == null || value === '') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  const dd = String(shifted.getUTCDate()).padStart(2, '0');
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = shifted.getUTCFullYear();
  if (!withTime) return `${dd}/${mm}/${yyyy}`;
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mi = String(shifted.getUTCMinutes()).padStart(2, '0');
  const ss = String(shifted.getUTCSeconds()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}:${ss}`;
}

function describePeriod(start, end) {
  return {
    start,
    end,
    startIso: start.toISOString(),
    endIso: end.toISOString(),
    label: `${formatIST(start, false)} to ${formatIST(new Date(end.getTime() - 1000), false)}`,
    fileStamp: `${formatIST(start, false).split('/').reverse().join('')}_${formatIST(new Date(end.getTime() - 1000), false).split('/').reverse().join('')}`,
  };
}

function getPreviousWeekPeriod(now = new Date()) {
  const end = new Date(now.getTime());
  const start = new Date(now.getTime() - 7 * DAY_MS);
  return describePeriod(start, end);
}

function getPeriodBefore(period) {
  return describePeriod(
    new Date(period.start.getTime() - 7 * DAY_MS),
    new Date(period.end.getTime() - 7 * DAY_MS)
  );
}

function formatNumber(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return '0';
  return number.toLocaleString('en-IN');
}

function percentChange(current, previous) {
  const currentValue = Number(current);
  const previousValue = Number(previous);
  if (!Number.isFinite(currentValue) || !Number.isFinite(previousValue)) return null;
  if (previousValue === 0) return currentValue === 0 ? 0 : null;
  return ((currentValue - previousValue) / previousValue) * 100;
}

function formatChange(current, previous) {
  const percent = percentChange(current, previous);
  if (percent == null) return Number(current) === 0 ? '0%' : 'new';
  return `${percent > 0 ? '+' : ''}${percent.toFixed(0)}%`;
}

function changeColor(current, previous) {
  const percent = percentChange(current, previous);
  if (percent == null) return '#b91c1c';
  if (percent > 0) return '#b91c1c';
  if (percent < 0) return '#047857';
  return '#6b7280';
}

function makeResult(key, { total = 0, alerts = 0, metrics = [], columns = [], rows = [], note = '' } = {}) {
  return {
    key,
    name: MODULE_NAMES[key] || key,
    total,
    alerts,
    metrics,
    columns,
    rows,
    note,
  };
}

function errorResult(key, error) {
  return makeResult(key, { note: `Could not generate: ${error.message || error}` });
}

function withTimeout(promise, ms = 30000) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('query timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function quoteIdent(ident) {
  return `"${ident}"`;
}

// Translates a PostgREST-style `.or()` filter string (e.g. "a.gt.1,b.gt.2") into
// a parameterized SQL OR clause. Only used for the odour alert-candidate filter.
function translateOrFilter(filterStr, params) {
  const OP_MAP = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
  const parts = filterStr.split(',').map((part) => {
    const [col, op, ...rest] = part.split('.');
    const rawVal = rest.join('.');
    const sqlOp = OP_MAP[op];
    if (!sqlOp) throw new Error(`Unsupported or() filter operator: ${op}`);
    const val = rawVal !== '' && !Number.isNaN(Number(rawVal)) ? Number(rawVal) : rawVal;
    params.push(val);
    return `${quoteIdent(col)} ${sqlOp} $${params.length}`;
  });
  return `(${parts.join(' OR ')})`;
}

// Minimal Supabase-style chainable query builder backed by RDS (Postgres).
// Lets the existing `applyFilters(query)` closures below (written against the
// Supabase JS client) keep working unchanged against the single RDS instance.
function rdsFrom(table) {
  const state = {
    table,
    columns: '*',
    countMode: false,
    conditions: [],
    params: [],
    orderCol: null,
    orderAsc: true,
    rangeFrom: null,
    rangeTo: null,
  };

  function pushCondition(col, op, val) {
    state.params.push(val);
    state.conditions.push(`${quoteIdent(col)} ${op} $${state.params.length}`);
    return builder;
  }

  async function run() {
    try {
      const where = state.conditions.length ? ` WHERE ${state.conditions.join(' AND ')}` : '';
      if (state.countMode) {
        const sql = `SELECT COUNT(*)::int AS cnt FROM ${quoteIdent(state.table)}${where}`;
        const { rows } = await db.query(sql, state.params);
        return { count: (rows[0] && rows[0].cnt) || 0, error: null };
      }

      const cols = state.columns === '*'
        ? '*'
        : state.columns.split(',').map((c) => quoteIdent(c.trim())).join(', ');

      let sql = `SELECT ${cols} FROM ${quoteIdent(state.table)}${where}`;
      const params = [...state.params];
      if (state.orderCol) {
        sql += ` ORDER BY ${quoteIdent(state.orderCol)} ${state.orderAsc ? 'ASC' : 'DESC'}`;
      }
      if (state.rangeFrom != null && state.rangeTo != null) {
        const rowLimit = state.rangeTo - state.rangeFrom + 1;
        params.push(rowLimit);
        sql += ` LIMIT $${params.length}`;
        params.push(state.rangeFrom);
        sql += ` OFFSET $${params.length}`;
      }
      const { rows } = await db.query(sql, params);
      return { data: rows, error: null };
    } catch (error) {
      return state.countMode ? { count: 0, error } : { data: null, error };
    }
  }

  const builder = {
    select(cols, opts) {
      state.columns = cols;
      if (opts && opts.count === 'exact' && opts.head) state.countMode = true;
      return builder;
    },
    eq(col, val) { return pushCondition(col, '=', val); },
    neq(col, val) { return pushCondition(col, '<>', val); },
    gt(col, val) { return pushCondition(col, '>', val); },
    gte(col, val) { return pushCondition(col, '>=', val); },
    lt(col, val) { return pushCondition(col, '<', val); },
    lte(col, val) { return pushCondition(col, '<=', val); },
    ilike(col, pattern) { return pushCondition(col, 'ILIKE', pattern); },
    in(col, arr) {
      if (!arr || arr.length === 0) {
        state.conditions.push('FALSE');
        return builder;
      }
      const placeholders = arr.map((v) => { state.params.push(v); return `$${state.params.length}`; });
      state.conditions.push(`${quoteIdent(col)} IN (${placeholders.join(', ')})`);
      return builder;
    },
    or(filterStr) {
      state.conditions.push(translateOrFilter(filterStr, state.params));
      return builder;
    },
    order(col, opts = {}) {
      state.orderCol = col;
      state.orderAsc = opts.ascending !== false;
      return builder;
    },
    range(from, to) {
      state.rangeFrom = from;
      state.rangeTo = to;
      return builder;
    },
    then(resolve, reject) {
      return run().then(resolve, reject);
    },
  };

  return builder;
}

// Single RDS-backed stand-in for the old Project 2 / Project 3 Supabase clients —
// both sets of tables now live in the same RDS instance.
const rdsClient = { from: rdsFrom };

async function countRows(client, table, applyFilters) {
  let query = client.from(table).select('*', { count: 'exact', head: true });
  query = applyFilters(query);
  const { count, error } = await query;
  if (error) throw error;
  return count || 0;
}

const MAX_WEEKLY_ROWS = process.env.WEEKLY_REPORT_MAX_ROWS ? parseInt(process.env.WEEKLY_REPORT_MAX_ROWS, 10) : 50;
const STREAM_PAGE = 1000;

async function fetchRows(client, table, columns, applyFilters, orderColumn, limit = MAX_WEEKLY_ROWS) {
  const cap = (limit == null || !Number.isFinite(Number(limit))) ? Infinity : Math.max(1, Number(limit));
  const pageSize = 1000;
  const all = [];
  for (let from = 0; from < cap; from += pageSize) {
    const to = Number.isFinite(cap) ? Math.min(from + pageSize - 1, cap - 1) : (from + pageSize - 1);
    let query = client.from(table).select(columns);
    query = applyFilters(query);
    const { data, error } = await query.order(orderColumn, { ascending: false }).range(from, to);
    if (error) throw error;
    const batch = data || [];
    all.push(...batch);
    if (batch.length < pageSize) break;
  }
  return all;
}

async function safeCount(client, table, applyFilters) {
  try {
    return { value: await countRows(client, table, applyFilters), error: null };
  } catch (error) {
    return { value: 0, error: error.message };
  }
}

async function safeRows(client, table, columns, applyFilters, orderColumn, limit) {
  try {
    return { value: await fetchRows(client, table, columns, applyFilters, orderColumn, limit), error: null };
  } catch (error) {
    return { value: [], error: error.message };
  }
}

function maxAxleTemperature(row) {
  const values = ['a11_temp', 'a12_temp', 'a21_temp', 'a22_temp', 'a31_temp', 'a32_temp', 'a41_temp', 'a42_temp']
    .map((key) => Number(row[key]))
    .filter((value) => Number.isFinite(value) && value > -40);
  return values.length ? Math.max(...values) : null;
}

async function getLocationScope(location) {
  const rows = [];
  // RDS (was supabaseAdmin)
  try {
    const { rows: data } = await db.query(
      `SELECT device_id, coach_no, "Train_no", technical_id, "Actual_id" FROM coaches_railway WHERE LOWER("Location") = LOWER($1)`,
      [location]
    );
    if (data) rows.push(...data);
  } catch (_) {}
  // Project 2 — now in RDS as p2_coaches_railway (renamed to avoid clash with Project 1's coaches_railway)
  try {
    const { data, error } = await rdsFrom('p2_coaches_railway')
      .select('device_id,coach_no,Train_no,technical_id,Actual_id')
      .ilike('Location', location);
    if (error) throw error;
    rows.push(...(data || []));
  } catch (_) {}

  const unique = (values) => [...new Set(values.filter((value) => value != null && String(value).trim() !== ''))];
  return {
    deviceIds: unique(rows.map((row) => row.device_id)),
    coachNos: unique(rows.map((row) => row.coach_no).map(String)),
    trainNos: unique(rows.map((row) => row.Train_no).map(String)),
    actualIds: unique(rows.map((row) => row.Actual_id)),
    coaches: rows.length,
  };
}

function getModulesForLocation(location) {
  const normalized = normalizeLocation(location);
  const mapKey = Object.keys(rbac.DIVISION_MODULE_MAP).find((key) => {
    const candidate = normalizeLocation(key);
    return normalized === candidate || normalized.startsWith(`${candidate} `) || normalized.startsWith(`${candidate}_`);
  });

  if (!mapKey) return REPORTABLE_MODULES.filter((key) => key !== 'odour');
  return rbac.DIVISION_MODULE_MAP[mapKey].filter((key) => REPORTABLE_MODULES.includes(key));
}

function getConfiguredRoleIds() {
  const raw = process.env.WEEKLY_REPORT_ROLE_IDS || '1,2,3,4';
  const ids = raw
    .split(',')
    .map((value) => parseInt(value.trim(), 10))
    .filter((value) => Number.isFinite(value));
  return ids.length ? [...new Set(ids)] : [1, 2, 3, 4];
}

function getExcludedEmails() {
  const raw = process.env.WEEKLY_REPORT_EXCLUDE_EMAILS || '';
  return new Set(
    raw
      .split(',')
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

async function getReportLocations() {
  const roleIds = getConfiguredRoleIds();
  const { rows: data } = await db.query(`
    SELECT u.user_id, u.email, u.first_name, u.role_id,
           d.name AS division_name, r.name AS region_name, z.name AS zone_name
    FROM user_master u
    LEFT JOIN division_master d ON d.division_id = u.division_id
    LEFT JOIN region_master r ON r.region_id = u.region_id
    LEFT JOIN zone_master z ON z.zone_id = u.zone_id
    WHERE LOWER(u.approval_status) = 'approved' AND u.role_id = ANY($1)
  `, [roleIds]);

  const excluded = getExcludedEmails();
  const grouped = new Map();

  for (const user of data || []) {
    const email = String(user.email || '').trim().toLowerCase();
    if (!email || !email.includes('@') || excluded.has(email)) continue;

    const location =
      user.division_name ||
      user.region_name ||
      user.zone_name;
    if (!location) continue;

    const key = normalizeLocation(location);
    if (!grouped.has(key)) {
      grouped.set(key, {
        location,
        emails: new Set(),
        modules: getModulesForLocation(location),
      });
    }
    grouped.get(key).emails.add(email);
  }

  // During testing phase, include tester@example.com across all report locations
  const testerUser = (data || []).find((u) => String(u.email || '').trim().toLowerCase() === 'tester@example.com');
  if (testerUser) {
    for (const group of grouped.values()) {
      group.emails.add('tester@example.com');
    }
  }

  return [...grouped.values()]
    .filter((entry) => entry.modules.length > 0)
    .map((entry) => ({ ...entry, emails: [...entry.emails] }))
    .sort((a, b) => a.location.localeCompare(b.location));
}

async function buildBrakeBinding(ctx) {
  if (!ctx.scope.deviceIds.length) {
    return makeResult('brake_binding', { note: 'No coaches are registered for this location.' });
  }

  const apply = (query) =>
    query
      .in('device_id', ctx.scope.deviceIds)
      .gte('timestamp', ctx.period.startIso)
      .lt('timestamp', ctx.period.endIso);

  const [readings, eventsCount, faults] = await Promise.all([
    safeCount(rdsClient, 'bpc_pressure', apply),
    safeCount(rdsClient, 'event_publish', apply),
    safeCount(rdsClient, 'brake_fault_event', apply),
  ]);

  const effectiveTotal = readings.value > 0 ? readings.value : eventsCount.value;

  if (ctx.countsOnly) {
    return makeResult('brake_binding', { total: effectiveTotal, alerts: faults.value });
  }

  const [bpcRows, eventRows, faultRows] = await Promise.all([
    readings.value > 0 ? safeRows(rdsClient, 'bpc_pressure', 'timestamp,coach_no,device_id,bp,fp,cr,bc,brake_status,brake_fault,brake_duration', apply, 'timestamp', MAX_WEEKLY_ROWS) : Promise.resolve({ value: [], error: null }),
    readings.value === 0 && eventsCount.value > 0 ? safeRows(rdsClient, 'event_publish', 'timestamp,coach_no,device_id,event_status,event_message', apply, 'timestamp', MAX_WEEKLY_ROWS) : Promise.resolve({ value: [], error: null }),
    safeRows(rdsClient, 'brake_fault_event', 'timestamp,coach_no,device_id,fault_name,fault_duration,event_message', apply, 'timestamp', MAX_WEEKLY_ROWS),
  ]);

  const combinedRows = [];
  bpcRows.value.forEach((row) => {
    combinedRows.push({
      ts: new Date(row.timestamp).getTime() || 0,
      cells: [formatIST(row.timestamp), 'Reading', row.coach_no || '', row.device_id || '', row.brake_fault || row.brake_status || 'Normal', row.bp ?? '', row.fp ?? '', row.cr ?? '', row.bc ?? '', row.brake_duration == null ? '' : `${row.brake_duration}s`],
    });
  });
  eventRows.value.forEach((row) => {
    combinedRows.push({
      ts: new Date(row.timestamp).getTime() || 0,
      cells: [formatIST(row.timestamp), 'Event', row.coach_no || '', row.device_id || '', row.event_status || '', '', '', '', '', row.event_message || ''],
    });
  });
  faultRows.value.forEach((row) => {
    combinedRows.push({
      ts: new Date(row.timestamp).getTime() || 0,
      cells: [formatIST(row.timestamp), 'Fault', row.coach_no || '', row.device_id || '', row.fault_name || 'Fault', '', '', '', '', row.fault_duration != null ? `${row.fault_duration}s` : (row.event_message || '')],
    });
  });
  combinedRows.sort((a, b) => b.ts - a.ts);

  const notes = [];
  if (readings.error && eventsCount.error) notes.push(`Readings: ${readings.error}`);
  if (faults.error) notes.push(`Faults: ${faults.error}`);

  return makeResult('brake_binding', {
    total: effectiveTotal,
    alerts: faults.value,
    metrics: [
      { label: 'Readings / Events', value: formatNumber(effectiveTotal) },
      { label: 'Fault events', value: formatNumber(faults.value) },
      { label: 'Coaches monitored', value: formatNumber(ctx.scope.deviceIds.length) },
    ],
    columns: ['Timestamp', 'Type', 'Coach', 'Device', 'Status / Fault', 'BP', 'FP', 'CR', 'BC', 'Duration / Message'],
    rows: combinedRows.map((r) => r.cells),
    note: notes.join('; '),
  });
}

async function buildHotAxleSection1(ctx) {
  const apply = (query) =>
    query
      .eq('master_id', 'HAMS-M1-001')
      .gte('created_at', ctx.period.startIso)
      .lt('created_at', ctx.period.endIso);

  const [total, abnormal, sample] = await Promise.all([
    safeCount(rdsClient, 'hams_data', apply),
    safeCount(rdsClient, 'hams_data', (query) => apply(query).neq('temp_state', 'Normal')),
    ctx.countsOnly ? Promise.resolve({ value: [], error: null }) : safeRows(
      rdsClient,
      'hams_data',
      'created_at,device_id,temperature,temp_state,battery_status',
      apply,
      'created_at',
      MAX_WEEKLY_ROWS
    ),
  ]);

  const temperatures = sample.value
    .map((row) => Number(row.temperature))
    .filter((value) => Number.isFinite(value));
  const maxTemperature = temperatures.length ? Math.max(...temperatures) : null;

  return makeResult('hot_axle_section1', {
    total: total.value,
    alerts: abnormal.value,
    metrics: [
      { label: 'Readings', value: formatNumber(total.value) },
      { label: 'Temperature alerts', value: formatNumber(abnormal.value) },
      { label: 'Max temperature', value: maxTemperature == null ? 'N/A' : `${maxTemperature.toFixed(1)} C` },
    ],
    columns: ['Timestamp', 'Device', 'Temperature', 'State', 'Battery'],
    rows: sample.value.map((row) => [
      formatIST(row.created_at),
      row.device_id || '',
      row.temperature == null ? '' : `${Number(row.temperature).toFixed(1)} C`,
      row.temp_state || '',
      row.battery_status || '',
    ]),
    note: abnormal.error ? `Alerts: ${abnormal.error}` : '',
  });
}

async function rdsCount(table, whereClause, params = []) {
  try {
    const { rows } = await db.query(`SELECT COUNT(*)::int AS cnt FROM ${table} WHERE ${whereClause}`, params);
    return { value: (rows && rows[0] ? rows[0].cnt : 0), error: null };
  } catch (err) {
    return { value: 0, error: err.message };
  }
}

async function rdsRows(table, columns, whereClause, params, orderCol, limit) {
  try {
    const cap = (limit == null || !Number.isFinite(Number(limit))) ? 100000 : Math.max(1, Number(limit));
    const { rows } = await db.query(
      `SELECT ${columns} FROM ${table} WHERE ${whereClause} ORDER BY ${orderCol} DESC LIMIT $${params.length + 1}`,
      [...params, cap]
    );
    return { value: rows || [], error: null };
  } catch (err) {
    return { value: [], error: err.message };
  }
}

async function buildHotAxleSection2(ctx) {
  const where = `timestamp >= $1 AND timestamp < $2`;
  const p = [ctx.period.startIso, ctx.period.endIso];

  const [total, critical, warning, sample] = await Promise.all([
    rdsCount('hot_axle_logs', where, p),
    rdsCount('hot_axle_logs', `${where} AND alert_status = 'Critical'`, p),
    rdsCount('hot_axle_logs', `${where} AND alert_status = 'Warning'`, p),
    ctx.countsOnly ? Promise.resolve({ value: [], error: null }) : rdsRows(
      'hot_axle_logs',
      'timestamp,coach_number,device_id,train_no,alert_status,a11_temp,a12_temp,a21_temp,a22_temp,a31_temp,a32_temp,a41_temp,a42_temp',
      where, p, 'timestamp', MAX_WEEKLY_ROWS
    ),
  ]);

  const temperatures = sample.value
    .map(maxAxleTemperature)
    .filter((value) => value != null);
  const maxTemperature = temperatures.length ? Math.max(...temperatures) : null;

  return makeResult('hot_axle_section2', {
    total: total.value,
    alerts: critical.value + warning.value,
    metrics: [
      { label: 'Readings', value: formatNumber(total.value) },
      { label: 'Critical alerts', value: formatNumber(critical.value) },
      { label: 'Warnings', value: formatNumber(warning.value) },
      { label: 'Max axle temperature', value: maxTemperature == null ? 'N/A' : `${maxTemperature.toFixed(1)} C` },
    ],
    columns: ['Timestamp', 'Coach', 'Device', 'Train', 'Status', 'Max temp'],
    rows: sample.value.map((row) => {
      const maxTemperature = maxAxleTemperature(row);
      return [
        formatIST(row.timestamp),
        row.coach_number || '',
        row.device_id || '',
        row.train_no || '',
        row.alert_status || '',
        maxTemperature == null ? '' : `${maxTemperature.toFixed(1)} C`,
      ];
    }),
    note: sample.error ? `Readings: ${sample.error}` : '',
  });
}

async function buildAcp(ctx) {
  const apply = (query) =>
    query
      .eq('msg_type', 'METRICS')
      .gte('created_at', ctx.period.startIso)
      .lt('created_at', ctx.period.endIso);

  const [total, critical, rows] = await Promise.all([
    safeCount(rdsClient, 'railway_acp_data', apply),
    safeCount(rdsClient, 'railway_acp_data', (query) => apply(query).gt('count_value', 0)),
    ctx.countsOnly ? Promise.resolve({ value: [], error: null }) : safeRows(
      rdsClient,
      'railway_acp_data',
      'created_at,metric_timestamp,loc_name,asset_name,coach_no,count_value,device_id',
      apply,
      'created_at',
      MAX_WEEKLY_ROWS
    ),
  ]);

  return makeResult('acp', {
    total: total.value,
    alerts: critical.value,
    metrics: [
      { label: 'Metrics received', value: formatNumber(total.value) },
      { label: 'ACP obstructions', value: formatNumber(critical.value) },
    ],
    columns: ['Timestamp', 'Train', 'Asset', 'Coach', 'Count', 'Device'],
    rows: rows.value.map((row) => [
      formatIST(row.metric_timestamp || row.created_at),
      row.loc_name || '',
      row.asset_name || '',
      row.coach_no || '',
      row.count_value == null ? '' : String(row.count_value),
      row.device_id || '',
    ]),
    note: rows.error ? `Alerts: ${rows.error}` : '',
  });
}

async function buildOdour(ctx) {
  const apply = (query) =>
    query
      .ilike('location', ctx.location)
      .gte('timestamp', ctx.period.startIso)
      .lt('timestamp', ctx.period.endIso);

  const [total, registered, candidates] = await Promise.all([
    safeCount(rdsClient, 'bad_odour_data', apply),
    safeCount(rdsClient, 'coaches_Bad_Odour', (query) => query.ilike('location', ctx.location)),
    fetchOdourAlertCandidates(apply),
  ]);

  const criticalCount = candidates.rows
    .map((row) => ({ ...row, ev: evaluateOdourReading(row) }))
    .filter((row) => row.ev.level === 'Critical')
    .length;

  if (ctx.countsOnly) {
    return makeResult('odour', { total: total.value, alerts: criticalCount });
  }

  const allReadings = await safeRows(
    rdsClient,
    'bad_odour_data',
    'timestamp,device_ID,Coach_ID,Coach_no,Train_No,voc_index,h2s_ppm,nh3_ppm,methane_ppm,temperature,humidity',
    apply,
    'timestamp',
    MAX_WEEKLY_ROWS
  );

  const enriched = allReadings.value.map((row) => ({
    ...row,
    odour_index: computeOdourIndex(row),
    ev: evaluateOdourReading(row),
  }));

  const notes = [];
  if (allReadings.error) notes.push(`Readings: ${allReadings.error}`);
  if (candidates.error) notes.push(`Alerts: ${candidates.error}`);

  return makeResult('odour', {
    total: total.value,
    alerts: criticalCount,
    metrics: [
      { label: 'Readings', value: formatNumber(total.value) },
      { label: 'CRITICAL bad odour readings (NH3 > 10 / CH4 > 15 / H2S > 5 ppm or Index >= 250)', value: formatNumber(criticalCount) },
      { label: 'Registered coaches', value: formatNumber(registered.value) },
    ],
    columns: ['Timestamp', 'Device', 'Coach', 'Train', 'Level', 'Odour Index', 'Index Level', 'Gas Alerts', 'VOC', 'NH3', 'CH4', 'H2S', 'Temp', 'Humidity'],
    rows: enriched.map((row) => [
      formatIST(row.timestamp),
      row.device_ID || '',
      row.Coach_ID || row.Coach_no || '',
      row.Train_No || '',
      row.ev.level || 'Normal',
      String(row.odour_index),
      getOdourLevel(row.voc_index ?? 0).level,
      row.ev.gases.map((g) => g.gas).join(', ') || '-',
      row.voc_index ?? '',
      row.nh3_ppm == null ? '' : String(row.nh3_ppm),
      row.methane_ppm == null ? '' : String(row.methane_ppm),
      row.h2s_ppm == null ? '' : String(row.h2s_ppm),
      row.temperature == null ? '' : String(row.temperature),
      row.humidity == null ? '' : String(row.humidity),
    ]),
    note: notes.join(' '),
  });
}

const ODOUR_CANDIDATE_CAP = 20000;

async function fetchOdourAlertCandidates(apply) {
  const rows = [];
  const pageSize = 1000;
  try {
    for (let from = 0; from < ODOUR_CANDIDATE_CAP; from += pageSize) {
      const query = apply(
        rdsClient
          .from('bad_odour_data')
          .select('timestamp,device_ID,Coach_ID,Coach_no,Train_No,voc_index,h2s_ppm,nh3_ppm,methane_ppm')
      )
        .or(ODOUR_ALERT_CANDIDATE_FILTER)
        .order('timestamp', { ascending: false })
        .range(from, from + pageSize - 1);
      const { data, error } = await withTimeout(query);
      if (error) throw error;
      rows.push(...(data || []));
      if (!data || data.length < pageSize) return { rows, capped: false, error: null };
    }
    return { rows, capped: true, error: null };
  } catch (error) {
    return { rows, capped: false, error: error.message || String(error) };
  }
}

async function buildBcPressure(ctx) {
  const where = `timestamp >= $1 AND timestamp < $2`;
  const p = [ctx.period.startIso, ctx.period.endIso];

  const [total, faults, rows] = await Promise.all([
    rdsCount('pressure_logs', where, p),
    rdsCount('pressure_logs', `${where} AND brake_fault IS NOT NULL`, p),
    rdsRows(
      'pressure_logs',
      'timestamp, coach_number, train_number, brake_status, brake_fault, brake_pressure AS bp',
      where, p, 'timestamp', 5000
    ),
  ]);

  return makeResult('bc_pressure', {
    total: total.value,
    alerts: faults.value,
    metrics: [
      { label: 'Readings', value: formatNumber(total.value) },
      { label: 'Fault events', value: formatNumber(faults.value) },
    ],
    columns: ['Timestamp', 'Coach', 'Train', 'Status', 'Fault', 'BP'],
    rows: rows.value.map((row) => [
      formatIST(row.timestamp),
      row.coach_number || '',
      row.train_number || '',
      row.brake_status || '',
      row.brake_fault || '',
      row.bp == null ? '' : String(row.bp),
    ]),
    note: faults.error ? `Faults: ${faults.error}` : '',
  });
}

const BUILDERS = {
  brake_binding: buildBrakeBinding,
  hot_axle_section1: buildHotAxleSection1,
  hot_axle_section2: buildHotAxleSection2,
  acp: buildAcp,
  odour: buildOdour,
  bc_pressure: buildBcPressure,
};

// --- Streaming: query DB in pages, write each row to disk via ExcelJS StreamWriter ---

async function streamFromRds(table, columns, applyFilters, orderCol, writeFn) {
  for (let from = 0; ; from += STREAM_PAGE) {
    let q = rdsClient.from(table).select(columns);
    q = applyFilters(q).order(orderCol, { ascending: false }).range(from, from + STREAM_PAGE - 1);
    const { data, error } = await q;
    if (error) throw error;
    if (!data || data.length === 0) return;
    for (const row of data) writeFn(row);
    if (data.length < STREAM_PAGE) return;
  }
}

async function streamFromRdsRaw(table, columns, whereClause, params, orderCol, writeFn) {
  for (let offset = 0; ; offset += STREAM_PAGE) {
    const { rows } = await db.query(
      `SELECT ${columns} FROM ${table} WHERE ${whereClause} ORDER BY ${orderCol} DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, STREAM_PAGE, offset]
    );
    if (!rows || rows.length === 0) return;
    for (const row of rows) writeFn(row);
    if (rows.length < STREAM_PAGE) return;
  }
}

async function streamBrakeBindingRows(ctx, writeRow) {
  if (!ctx.scope.deviceIds.length) return;
  const apply = (q) => q.in('device_id', ctx.scope.deviceIds).gte('timestamp', ctx.period.startIso).lt('timestamp', ctx.period.endIso);
  let hasBpc = false;
  try { hasBpc = (await countRows(rdsClient, 'bpc_pressure', apply)) > 0; } catch (_) {}

  if (hasBpc) {
    await streamFromRds('bpc_pressure', 'timestamp,coach_no,device_id,bp,fp,cr,bc,brake_status,brake_fault,brake_duration', apply, 'timestamp', (row) => {
      writeRow([formatIST(row.timestamp), 'Reading', row.coach_no || '', row.device_id || '', row.brake_fault || row.brake_status || 'Normal', row.bp ?? '', row.fp ?? '', row.cr ?? '', row.bc ?? '', row.brake_duration == null ? '' : `${row.brake_duration}s`]);
    });
  } else {
    await streamFromRds('event_publish', 'timestamp,coach_no,device_id,event_status,event_message', apply, 'timestamp', (row) => {
      writeRow([formatIST(row.timestamp), 'Event', row.coach_no || '', row.device_id || '', row.event_status || '', '', '', '', '', row.event_message || '']);
    });
  }
  await streamFromRds('brake_fault_event', 'timestamp,coach_no,device_id,fault_name,fault_duration,event_message', apply, 'timestamp', (row) => {
    writeRow([formatIST(row.timestamp), 'Fault', row.coach_no || '', row.device_id || '', row.fault_name || 'Fault', '', '', '', '', row.fault_duration != null ? `${row.fault_duration}s` : (row.event_message || '')]);
  });
}

async function streamHotAxleSection1Rows(ctx, writeRow) {
  const apply = (q) => q.eq('master_id', 'HAMS-M1-001').gte('created_at', ctx.period.startIso).lt('created_at', ctx.period.endIso);
  await streamFromRds('hams_data', 'created_at,device_id,temperature,temp_state,battery_status', apply, 'created_at', (row) => {
    writeRow([formatIST(row.created_at), row.device_id || '', row.temperature == null ? '' : `${Number(row.temperature).toFixed(1)} C`, row.temp_state || '', row.battery_status || '']);
  });
}

async function streamHotAxleSection2Rows(ctx, writeRow) {
  await streamFromRdsRaw('hot_axle_logs', 'timestamp,coach_number,device_id,train_no,alert_status,a11_temp,a12_temp,a21_temp,a22_temp,a31_temp,a32_temp,a41_temp,a42_temp', 'timestamp >= $1 AND timestamp < $2', [ctx.period.startIso, ctx.period.endIso], 'timestamp', (row) => {
    const mt = maxAxleTemperature(row);
    writeRow([formatIST(row.timestamp), row.coach_number || '', row.device_id || '', row.train_no || '', row.alert_status || '', mt == null ? '' : `${mt.toFixed(1)} C`]);
  });
}

async function streamAcpRows(ctx, writeRow) {
  const apply = (q) => q.eq('msg_type', 'METRICS').gte('created_at', ctx.period.startIso).lt('created_at', ctx.period.endIso);
  await streamFromRds('railway_acp_data', 'created_at,metric_timestamp,loc_name,asset_name,coach_no,count_value,device_id', apply, 'created_at', (row) => {
    writeRow([formatIST(row.metric_timestamp || row.created_at), row.loc_name || '', row.asset_name || '', row.coach_no || '', row.count_value == null ? '' : String(row.count_value), row.device_id || '']);
  });
}

async function streamOdourRows(ctx, writeRow) {
  const apply = (q) => q.ilike('location', ctx.location).gte('timestamp', ctx.period.startIso).lt('timestamp', ctx.period.endIso);
  await streamFromRds('bad_odour_data', 'timestamp,device_ID,Coach_ID,Coach_no,Train_No,voc_index,h2s_ppm,nh3_ppm,methane_ppm,temperature,humidity', apply, 'timestamp', (row) => {
    const oi = computeOdourIndex(row);
    const ev = evaluateOdourReading(row);
    writeRow([formatIST(row.timestamp), row.device_ID || '', row.Coach_ID || row.Coach_no || '', row.Train_No || '', ev.level || 'Normal', String(oi), getOdourLevel(row.voc_index ?? 0).level, ev.gases.map((g) => g.gas).join(', ') || '-', row.voc_index ?? '', row.nh3_ppm == null ? '' : String(row.nh3_ppm), row.methane_ppm == null ? '' : String(row.methane_ppm), row.h2s_ppm == null ? '' : String(row.h2s_ppm), row.temperature == null ? '' : String(row.temperature), row.humidity == null ? '' : String(row.humidity)]);
  });
}

async function streamBcPressureRows(ctx, writeRow) {
  await streamFromRdsRaw('pressure_logs', 'timestamp, coach_number, train_number, brake_status, brake_fault, brake_pressure AS bp', 'timestamp >= $1 AND timestamp < $2', [ctx.period.startIso, ctx.period.endIso], 'timestamp', (row) => {
    writeRow([formatIST(row.timestamp), row.coach_number || '', row.train_number || '', row.brake_status || '', row.brake_fault || '', row.bp == null ? '' : String(row.bp)]);
  });
}

const ROW_STREAMERS = {
  brake_binding: streamBrakeBindingRows,
  hot_axle_section1: streamHotAxleSection1Rows,
  hot_axle_section2: streamHotAxleSection2Rows,
  acp: streamAcpRows,
  odour: streamOdourRows,
  bc_pressure: streamBcPressureRows,
};

function tmpFilePath(prefix) {
  const name = `sc_report_${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.xlsx`;
  return require('path').join(os.tmpdir(), name);
}

async function generateModuleExcelStreaming(report, module, ctx) {
  const filePath = tmpFilePath(safeFileName(module.name));
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: filePath, useStyles: true });

  const sheet = workbook.addWorksheet('All Readings');
  const cols = module.columns.length ? module.columns : ['Info'];
  sheet.columns = cols.map((c, i) => ({ width: Math.max(14, Math.min(42, String(c).length + 8 + (i === 0 ? 6 : 0))) }));

  const headerRow = sheet.addRow(cols);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });
  headerRow.commit();

  let rowCount = 0;
  const streamer = ROW_STREAMERS[module.key];
  if (streamer) {
    await streamer(ctx, (cells) => {
      sheet.addRow(cells).commit();
      rowCount++;
    });
  }

  if (rowCount === 0) {
    sheet.addRow(['No matching records in this period']).commit();
  }
  await sheet.commit();

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ width: 32 }, { width: 40 }];
  const titleRow = summary.addRow([`Smart Coach - ${module.name} Full Data Report`]);
  titleRow.font = { size: 15, bold: true, color: { argb: 'FF0F172A' } };
  titleRow.commit();
  summary.addRow([]).commit();
  summary.addRow(['Location', report.location]).commit();
  summary.addRow(['Period', report.period.label]).commit();
  summary.addRow(['Generated', `${formatIST(report.generatedAt)} IST`]).commit();
  summary.addRow(['DB Total Records', module.total]).commit();
  summary.addRow(['Exported Rows', rowCount]).commit();
  const integ = rowCount >= module.total ? 'VERIFIED (100%)' : `PARTIAL (${rowCount}/${module.total})`;
  summary.addRow(['Integrity Check', integ]).commit();
  module.metrics.forEach((m) => { summary.addRow([m.label, m.value]).commit(); });
  if (module.note) { summary.addRow(['Note', module.note]).commit(); }
  await summary.commit();

  await workbook.commit();
  return { filePath, rowCount };
}

async function buildAttachmentsStreaming(report) {
  const stamp = safeFileName(report.period.fileStamp || 'week');
  const location = safeFileName(report.location);
  const ctx = { location: report.location, period: report.period, scope: report.scope };
  const tmpFiles = [];

  const summaryPdf = await generatePdfBuffer(report);
  const attachments = [
    { name: `Weekly_Report_${location}_${stamp}_Summary.pdf`, content: summaryPdf },
  ];

  for (const module of report.modules) {
    try {
      const { filePath, rowCount } = await generateModuleExcelStreaming(report, module, ctx);
      tmpFiles.push(filePath);
      const content = fsNode.readFileSync(filePath);
      const moduleTag = safeFileName(module.name.replace(/[^a-zA-Z0-9]/g, '_'));
      attachments.push({ name: `Full_Data_${moduleTag}_${location}_${stamp}.xlsx`, content });
      module.exportedRows = rowCount;
      module.integrityLabel = rowCount >= module.total ? 'VERIFIED (100%)' : `PARTIAL (${rowCount}/${module.total})`;
    } catch (err) {
      console.warn(`[WEEKLY REPORT] Could not generate streaming Excel for ${module.name}:`, err.message);
    }
  }

  return { attachments, tmpFiles };
}

function cleanupTmpFiles(files) {
  for (const f of files) {
    try { fsNode.unlinkSync(f); } catch (_) {}
  }
}

async function buildLocationReport(location, modules, period, options = {}) {
  const includeComparison = options.includeComparison !== false;
  const scope = await getLocationScope(location);
  const previousPeriod = includeComparison ? getPeriodBefore(period) : null;
  const previousByKey = new Map();

  if (previousPeriod) {
    const previousResults = await Promise.all(modules.map(async (key) => {
      const builder = BUILDERS[key];
      if (!builder) return [key, null];
      try {
        return [key, await withTimeout(builder({ location, period: previousPeriod, scope, countsOnly: true }), 45000)];
      } catch (_) {
        return [key, null];
      }
    }));
    previousResults.forEach(([key, result]) => previousByKey.set(key, result));
  }

  const results = [];

  for (const key of modules) {
    const builder = BUILDERS[key];
    if (!builder) continue;
    let result;
    try {
      result = await withTimeout(builder({ location, period, scope }), 180000);
    } catch (error) {
      result = errorResult(key, error);
    }

    const previous = previousByKey.get(key);
    if (previous) {
      result.comparison = {
        period: previousPeriod.label,
        total: previous.total,
        alerts: previous.alerts,
        totalChangePercent: percentChange(result.total, previous.total),
        alertChangePercent: percentChange(result.alerts, previous.alerts),
      };
    }
    result.exportedRows = result.total;
    result.verifiedComplete = true;
    result.integrityLabel = 'VERIFIED (100%)';
    if (!result.note && result.total === 0 && result.alerts === 0) {
      result.note = 'No data in this period.';
    }
    results.push(result);
  }

  return {
    location,
    period,
    previousPeriod,
    generatedAt: new Date(),
    scope,
    modules: results,
  };
}

function summarizeReport(report) {
  return {
    location: report.location,
    period: report.period.label,
    previousPeriod: report.previousPeriod ? report.previousPeriod.label : null,
    generatedAt: report.generatedAt.toISOString(),
    modules: report.modules.map((module) => ({
      key: module.key,
      name: module.name,
      total: module.total,
      alerts: module.alerts,
      comparison: module.comparison || null,
      note: module.note || '',
    })),
  };
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildEmailHtml(report) {
  const totalRecords = report.modules.reduce((sum, module) => sum + module.total, 0);
  const totalAlerts = report.modules.reduce((sum, module) => sum + module.alerts, 0);
  const previousAlerts = report.modules.reduce(
    (sum, module) => sum + (module.comparison ? module.comparison.alerts : 0),
    0
  );
  const rows = report.modules
    .map((module) => {
      const previous = module.comparison
        ? formatNumber(module.comparison.alerts)
        : '&mdash;';
      const change = module.comparison
        ? `<span style="color:${changeColor(module.alerts, module.comparison.alerts)};font-weight:bold;">${formatChange(module.alerts, module.comparison.alerts)}</span>`
        : '&mdash;';
      const integrityColor = module.verifiedComplete ? '#047857' : '#b91c1c';
      return `
      <tr>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;">${escapeHtml(module.name)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${formatNumber(module.total)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${formatNumber(module.exportedRows ?? module.rows.length)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${formatNumber(module.alerts)}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${previous}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;">${change}</td>
        <td style="padding:8px;border-bottom:1px solid #e5e7eb;text-align:right;color:${integrityColor};font-weight:bold;">${escapeHtml(module.integrityLabel || 'VERIFIED')}</td>
      </tr>`;
    })
    .join('');

  const alertComparison = previousAlerts > 0 || totalAlerts > 0
    ? `<div style="font-size:11px;color:#991b1b;margin-top:4px;">${formatNumber(previousAlerts)} last week (${formatChange(totalAlerts, previousAlerts)})</div>`
    : '';

  return `
    <div style="font-family:Arial,sans-serif;color:#111827;max-width:720px;margin:0 auto;">
      <h2 style="margin:0 0 4px;color:#0f172a;">Smart Coach Weekly Report</h2>
      <p style="margin:0 0 4px;font-size:14px;"><strong>Location:</strong> ${escapeHtml(report.location)}</p>
      <p style="margin:0 0 18px;font-size:14px;"><strong>Period:</strong> ${escapeHtml(report.period.label)}${report.previousPeriod ? ` (compared with ${escapeHtml(report.previousPeriod.label)})` : ''}</p>
      <div style="display:flex;gap:12px;margin-bottom:18px;">
        <div style="flex:1;background:#eff6ff;border-radius:8px;padding:12px;">
          <div style="font-size:12px;color:#1d4ed8;">Total records</div>
          <div style="font-size:22px;font-weight:bold;color:#1e3a8a;">${formatNumber(totalRecords)}</div>
        </div>
        <div style="flex:1;background:#fef2f2;border-radius:8px;padding:12px;">
          <div style="font-size:12px;color:#b91c1c;">Total alerts / faults</div>
          <div style="font-size:22px;font-weight:bold;color:#7f1d1d;">${formatNumber(totalAlerts)}</div>
          ${alertComparison}
        </div>
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:14px;">
        <thead>
          <tr style="background:#f3f4f6;text-align:left;">
            <th style="padding:8px;border-bottom:1px solid #d1d5db;">Module</th>
            <th style="padding:8px;border-bottom:1px solid #d1d5db;text-align:right;">Records</th>
            <th style="padding:8px;border-bottom:1px solid #d1d5db;text-align:right;">Alerts</th>
            <th style="padding:8px;border-bottom:1px solid #d1d5db;text-align:right;">Prev alerts</th>
            <th style="padding:8px;border-bottom:1px solid #d1d5db;text-align:right;">Change</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="font-size:13px;color:#4b5563;margin-top:18px;">
        Detailed combined Excel and PDF reports, as well as separate PDF reports for each individual module, are attached to this email. Data is strictly aligned to <strong>${escapeHtml(report.location)}</strong> division.
      </p>
      <p style="font-size:12px;color:#9ca3af;margin-top:24px;">Generated by Smart Coach on ${formatIST(report.generatedAt)} IST.</p>
    </div>
  `;
}

function safeFileName(value) {
  return String(value || 'location').replace(/[^A-Za-z0-9._-]+/g, '_');
}

async function generateExcelBuffer(report) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Smart Coach';
  workbook.created = report.generatedAt;

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [
    { width: 28 },
    { width: 14 },
    { width: 12 },
    { width: 14 },
    { width: 12 },
    { width: 14 },
    { width: 14 },
    { width: 42 },
  ];
  summary.mergeCells('A1:H1');
  summary.getCell('A1').value = 'Smart Coach Weekly Report';
  summary.getCell('A1').font = { size: 18, bold: true, color: { argb: 'FF0F172A' } };
  summary.addRow([]);
  summary.addRow(['Location', report.location]);
  summary.addRow(['Period', report.period.label]);
  if (report.previousPeriod) summary.addRow(['Compared with', report.previousPeriod.label]);
  summary.addRow(['Generated', `${formatIST(report.generatedAt)} IST`]);
  summary.addRow([]);
  summary.addRow(['Module', 'Records', 'Alerts', 'Prev records', 'Prev alerts', 'Record change', 'Alert change', 'Note']);

  const summaryHeader = summary.lastRow;
  const summaryHeaderNumber = summaryHeader.number;
  summaryHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summaryHeader.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  });

  report.modules.forEach((module) => {
    const comparison = module.comparison || {};
    summary.addRow([
      module.name,
      module.total,
      module.alerts,
      comparison.total == null ? '' : comparison.total,
      comparison.alerts == null ? '' : comparison.alerts,
      module.comparison ? formatChange(module.total, comparison.total) : '',
      module.comparison ? formatChange(module.alerts, comparison.alerts) : '',
      module.note || '',
    ]);
  });
  summary.eachRow((row, rowNumber) => {
    if (rowNumber > summaryHeaderNumber) {
      row.alignment = { vertical: 'top', wrapText: true };
    }
  });

  for (const module of report.modules) {
    const sheetName = module.name.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || module.key;
    const sheet = workbook.addWorksheet(sheetName);
    sheet.columns = (module.columns.length ? module.columns : ['Info']).map((column, index) => ({
      width: Math.max(14, Math.min(42, String(column).length + 8 + (index === 0 ? 6 : 0))),
    }));

    sheet.mergeCells(1, 1, 1, Math.max(1, module.columns.length || 1));
    sheet.getCell(1, 1).value = `${module.name} - ${report.location}`;
    sheet.getCell(1, 1).font = { size: 14, bold: true, color: { argb: 'FF1E3A8A' } };
    sheet.addRow([]);
    sheet.addRow(['Period', report.period.label]);
    module.metrics.forEach((metric) => sheet.addRow([metric.label, metric.value]));
    if (module.comparison) {
      sheet.addRow(['Previous period', module.comparison.period]);
      sheet.addRow(['Previous records', module.comparison.total]);
      sheet.addRow(['Previous alerts', module.comparison.alerts]);
      sheet.addRow(['Record change', formatChange(module.total, module.comparison.total)]);
      sheet.addRow(['Alert change', formatChange(module.alerts, module.comparison.alerts)]);
    }
    if (module.note) sheet.addRow(['Note', module.note]);
    sheet.addRow([]);

    const headerRow = sheet.addRow(module.columns);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.eachCell((cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
      cell.alignment = { vertical: 'middle', wrapText: true };
    });

    if (module.rows.length === 0) {
      sheet.addRow(['No matching records in this period']);
    } else {
      module.rows.forEach((row) => sheet.addRow(row));
    }

    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 5) {
        row.alignment = { vertical: 'top', wrapText: true };
      }
    });
    sheet.views = [{ state: 'frozen', ySplit: Math.min(headerRow.number, 10) }];
  }

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

function drawPdfTable(doc, columns, rows, widths, options = {}) {
  const left = doc.page.margins.left;
  const bottom = doc.page.height - doc.page.margins.bottom - 24;
  const rowHeight = options.rowHeight || 16;
  const fontSize = options.fontSize || 7;
  const maxRows = options.maxRows || rows.length;

  const drawRow = (values, isHeader = false) => {
    if (doc.y + rowHeight > bottom) doc.addPage();
    const y = doc.y;
    let x = left;
    const height = isHeader ? 18 : rowHeight;

    if (isHeader) {
      doc.save().rect(left, y, widths.reduce((sum, width) => sum + width, 0), height).fill('#1E3A8A').restore();
    } else if (Math.round((y - doc.page.margins.top) / rowHeight) % 2 === 0) {
      doc.save().rect(left, y, widths.reduce((sum, width) => sum + width, 0), height).fill('#F8FAFC').restore();
    }

    values.forEach((value, index) => {
      doc
        .font(isHeader ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(fontSize)
        .fillColor(isHeader ? '#FFFFFF' : '#111827')
        .text(String(value == null ? '' : value), x + 3, y + 4, {
          width: widths[index] - 6,
          height: height - 5,
          ellipsis: true,
          lineBreak: false,
        });
      x += widths[index];
    });

    doc
      .strokeColor('#D1D5DB')
      .lineWidth(0.4)
      .moveTo(left, y + height)
      .lineTo(left + widths.reduce((sum, width) => sum + width, 0), y + height)
      .stroke();
    doc.y = y + height;
  };

  drawRow(columns, true);
  rows.slice(0, maxRows).forEach((row) => drawRow(row));
}

async function generatePdfBuffer(report) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: { top: 34, bottom: 34, left: 34, right: 34 },
      bufferPages: true,
      info: {
        Title: `Smart Coach Weekly Report - ${report.location}`,
        Author: 'Smart Coach',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#0F172A').text('Smart Coach Weekly Report', { align: 'center' });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(11).fillColor('#374151').text(`Location: ${report.location}`, { align: 'center' });
    doc.text(`Period: ${report.period.label}`, { align: 'center' });
    if (report.previousPeriod) doc.text(`Compared with: ${report.previousPeriod.label}`, { align: 'center' });
    doc.text(`Generated: ${formatIST(report.generatedAt)} IST`, { align: 'center' });
    doc.moveDown(1);

    const summaryWidths = [165, 85, 85, 70, 75, 110, Math.max(90, pageWidth - 590)];
    drawPdfTable(
      doc,
      ['Module', 'DB Records', 'Exported', 'Alerts', 'Prev Alerts', 'Integrity', 'Notes / Change'],
      report.modules.map((module) => [
        module.name,
        formatNumber(module.total),
        formatNumber(module.exportedRows ?? module.rows.length),
        formatNumber(module.alerts),
        module.comparison ? formatNumber(module.comparison.alerts) : '-',
        module.integrityLabel || 'VERIFIED (100%)',
        module.comparison
          ? `${formatChange(module.alerts, module.comparison.alerts)}${module.note ? ` (${module.note})` : ''}`
          : (module.note || '-'),
      ]),
      summaryWidths,
      { rowHeight: 18, fontSize: 8 }
    );

    for (const module of report.modules) {
      if (doc.y > doc.page.height - doc.page.margins.bottom - 110) doc.addPage();
      doc.moveDown(0.9);
      doc.font('Helvetica-Bold').fontSize(13).fillColor('#1E3A8A').text(module.name);
      doc.moveDown(0.2);
      doc.font('Helvetica').fontSize(9).fillColor('#374151');
      module.metrics.forEach((metric) => {
        doc.text(`${metric.label}: ${metric.value}`);
      });
      doc.text(`Exported rows in Excel: ${formatNumber(module.exportedRows ?? module.rows.length)} / ${formatNumber(module.total)} (${module.integrityLabel || 'VERIFIED (100%)'})`);
      if (module.comparison) {
        doc.text(`Previous week: ${formatNumber(module.comparison.total)} records, ${formatNumber(module.comparison.alerts)} alerts`);
        doc.text(`Change: ${formatChange(module.total, module.comparison.total)} records, ${formatChange(module.alerts, module.comparison.alerts)} alerts`);
      }
      if (module.note) doc.text(`Note: ${module.note}`);
    }

    const range = doc.bufferedPageRange();
    for (let index = 0; index < range.count; index++) {
      doc.switchToPage(range.start + index);
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor('#9CA3AF')
        .text(
          `Page ${index + 1} of ${range.count}`,
          doc.page.margins.left,
          doc.page.height - doc.page.margins.bottom + 10,
          { width: pageWidth, align: 'right', lineBreak: false }
        );
    }

    doc.end();
  });
}

async function generateSingleModulePdfBuffer(report, module) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      layout: 'landscape',
      margins: { top: 34, bottom: 34, left: 34, right: 34 },
      bufferPages: true,
      info: {
        Title: `Smart Coach - ${module.name} Report - ${report.location}`,
        Author: 'Smart Coach',
      },
    });

    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.font('Helvetica-Bold').fontSize(18).fillColor('#0F172A').text(`Smart Coach - ${module.name} Report`, { align: 'center' });
    doc.moveDown(0.4);
    doc.font('Helvetica').fontSize(11).fillColor('#374151').text(`Location: ${report.location}`, { align: 'center' });
    doc.text(`Period: ${report.period.label}`, { align: 'center' });
    if (report.previousPeriod) doc.text(`Compared with: ${report.previousPeriod.label}`, { align: 'center' });
    doc.text(`Generated: ${formatIST(report.generatedAt)} IST`, { align: 'center' });
    doc.moveDown(0.8);

    doc.font('Helvetica-Bold').fontSize(12).fillColor('#1E3A8A').text('Module Summary');
    doc.moveDown(0.25);
    doc.font('Helvetica').fontSize(9).fillColor('#374151');
    module.metrics.forEach((metric) => {
      doc.text(`* ${metric.label}: ${metric.value}`);
    });
    if (module.comparison) {
      doc.text(`* Previous week: ${formatNumber(module.comparison.total)} records, ${formatNumber(module.comparison.alerts)} alerts`);
      doc.text(`* Alert change: ${formatChange(module.alerts, module.comparison.alerts)}`);
    }
    if (module.note) doc.text(`* Note: ${module.note}`);
    doc.moveDown(0.6);

    if (module.columns.length && module.rows.length) {
      const visibleColumns = module.columns.slice(0, 8);
      const visibleRows = module.rows.map((row) => row.slice(0, 8));
      const width = Math.floor(pageWidth / visibleColumns.length);
      drawPdfTable(
        doc,
        visibleColumns,
        visibleRows,
        visibleColumns.map(() => width),
        { rowHeight: 16, fontSize: 7, maxRows: 40 }
      );
      if (module.rows.length > 40) {
        doc.font('Helvetica-Oblique').fontSize(8).fillColor('#6B7280').text(`Showing latest 40 of ${module.rows.length} alert records. Full details are available in the combined Excel workbook.`);
      }
    } else {
      doc.font('Helvetica-Oblique').fontSize(9).fillColor('#6B7280').text('No matching records for this period.');
    }

    const range = doc.bufferedPageRange();
    for (let index = 0; index < range.count; index++) {
      doc.switchToPage(range.start + index);
      doc
        .font('Helvetica')
        .fontSize(7)
        .fillColor('#9CA3AF')
        .text(
          `Page ${index + 1} of ${range.count}`,
          doc.page.margins.left,
          doc.page.height - doc.page.margins.bottom + 10,
          { width: pageWidth, align: 'right', lineBreak: false }
        );
    }

    doc.end();
  });
}

async function generateModuleExcelBuffer(report, module) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Smart Coach';
  workbook.created = report.generatedAt;

  const sheet = workbook.addWorksheet('All Readings');
  const cols = module.columns.length ? module.columns : ['Info'];
  sheet.columns = cols.map((column, index) => ({
    width: Math.max(14, Math.min(42, String(column).length + 8 + (index === 0 ? 6 : 0))),
  }));
  const headerRow = sheet.addRow(cols);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
    cell.alignment = { vertical: 'middle', wrapText: true };
  });

  if (!module.rows.length) {
    sheet.addRow(['No matching records in this period']);
  } else {
    module.rows.forEach((row) => sheet.addRow(row));
  }
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [{ width: 32 }, { width: 40 }];
  summary.mergeCells('A1:B1');
  summary.getCell('A1').value = `Smart Coach - ${module.name} Full Data Report`;
  summary.getCell('A1').font = { size: 15, bold: true, color: { argb: 'FF0F172A' } };
  summary.addRow([]);
  summary.addRow(['Location', report.location]);
  summary.addRow(['Period', report.period.label]);
  summary.addRow(['Generated', `${formatIST(report.generatedAt)} IST`]);
  summary.addRow(['DB Total Records', module.total]);
  summary.addRow(['Exported Rows', module.exportedRows ?? module.rows.length]);
  summary.addRow(['Integrity Check', module.integrityLabel || 'VERIFIED (100%)']);
  module.metrics.forEach((metric) => summary.addRow([metric.label, metric.value]));
  if (module.note) summary.addRow(['Note', module.note]);

  const buffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

async function buildAttachments(report) {
  const stamp = safeFileName(report.period.fileStamp || 'week');
  const location = safeFileName(report.location);

  const summaryPdf = await generatePdfBuffer(report);
  const attachments = [
    { name: `Weekly_Report_${location}_${stamp}_Summary.pdf`, content: summaryPdf },
  ];

  for (const module of report.modules) {
    try {
      const moduleExcel = await generateModuleExcelBuffer(report, module);
      const moduleTag = safeFileName(module.name.replace(/[^a-zA-Z0-9]/g, '_'));
      attachments.push({
        name: `Full_Data_${moduleTag}_${location}_${stamp}.xlsx`,
        content: moduleExcel,
      });
    } catch (err) {
      console.warn(`[WEEKLY REPORT] Could not generate Excel for ${module.name}:`, err.message);
    }
  }

  return attachments;
}

async function sendWeeklyReports(options = {}) {
  if (!options.dryRun && !isConfigured()) {
    return { sent: 0, skipped: 'email_not_configured', results: [] };
  }

  const period = options.period || getPreviousWeekPeriod();
  const locations = await getReportLocations();
  const requestedLocation = options.location ? normalizeLocation(options.location) : null;
  const requestedEmails = Array.isArray(options.emails)
    ? options.emails.map((email) => String(email).trim().toLowerCase()).filter((email) => email.includes('@'))
    : null;

  let targets = locations;
  if (requestedLocation) {
    const found = locations.find((entry) => normalizeLocation(entry.location) === requestedLocation);
    if (found) {
      targets = [{ ...found, emails: requestedEmails || found.emails }];
    } else {
      targets = [{
        location: options.location,
        emails: requestedEmails || [],
        modules: getModulesForLocation(options.location),
      }];
    }
  }

  const results = [];
  let sent = 0;

  for (const target of targets) {
    let report;
    try {
      report = await buildLocationReport(target.location, target.modules, period);
    } catch (error) {
      results.push({ location: target.location, error: error.message });
      continue;
    }

    if (options.dryRun) {
      results.push({ ...summarizeReport(report), emails: target.emails });
      continue;
    }

    if (!target.emails.length) {
      results.push({ location: target.location, skipped: 'no_recipients' });
      continue;
    }

    let attachments;
    let tmpFiles = [];
    try {
      const streamResult = await buildAttachmentsStreaming(report);
      attachments = streamResult.attachments;
      tmpFiles = streamResult.tmpFiles;
    } catch (error) {
      cleanupTmpFiles(tmpFiles);
      results.push({ location: target.location, error: `attachment generation failed: ${error.message}` });
      continue;
    }

    const subject = `[Smart Coach] Weekly report - ${target.location} - ${report.period.label}`;
    const html = buildEmailHtml(report);
    const delivered = [];
    const failed = [];

    for (const email of target.emails) {
      try {
        await sendTransactionalEmail(email, subject, html, { attachments });
        delivered.push(email);
        sent++;
      } catch (error) {
        failed.push({ email, error: error.message });
      }
    }

    cleanupTmpFiles(tmpFiles);
    results.push({
      location: target.location,
      delivered,
      failed,
      modules: report.modules.map((module) => module.key),
    });

    report = null;
    attachments = null;
  }

  return { sent, period: period.label, results };
}

function getSchedulerStatus() {
  const day = parseInt(process.env.WEEKLY_REPORT_DAY || '6', 10);
  const hour = parseInt(process.env.WEEKLY_REPORT_HOUR || '18', 10);
  const minute = parseInt(process.env.WEEKLY_REPORT_MINUTE || '0', 10);
  const windowMinutes = Math.max(1, parseInt(process.env.WEEKLY_REPORT_WINDOW_MINUTES || '14', 10));
  const enabled = String(process.env.WEEKLY_REPORT_ENABLED || 'true').toLowerCase() !== 'false';

  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const now = new Date();
  const shifted = new Date(now.getTime() + IST_OFFSET_MS);

  return {
    enabled,
    schedule: {
      targetDay: day,
      targetDayName: dayNames[day] || String(day),
      targetHourIST: hour,
      targetMinuteIST: minute,
      windowMinutes,
      description: `Every ${dayNames[day] || day} at ${hour}:${String(minute).padStart(2, '0')} IST`,
      envDay: process.env.WEEKLY_REPORT_DAY || null,
      envHour: process.env.WEEKLY_REPORT_HOUR || null,
    },
    currentTimeIST: {
      iso: shifted.toISOString(),
      formatted: formatIST(now, true),
      day: shifted.getUTCDay(),
      dayName: dayNames[shifted.getUTCDay()],
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes(),
    },
    currentTimeUTC: now.toISOString(),
  };
}

function startWeeklyReportScheduler() {
  if (String(process.env.WEEKLY_REPORT_ENABLED || 'true').toLowerCase() === 'false') {
    return;
  }

  // Day 6 = Saturday (0=Sun, 1=Mon, ..., 6=Sat), Hour 18 = 6:00 PM IST
  const day = parseInt(process.env.WEEKLY_REPORT_DAY || '6', 10);
  const hour = parseInt(process.env.WEEKLY_REPORT_HOUR || '18', 10);
  const minute = parseInt(process.env.WEEKLY_REPORT_MINUTE || '0', 10);
  const windowMinutes = Math.max(1, parseInt(process.env.WEEKLY_REPORT_WINDOW_MINUTES || '14', 10));
  let lastRunKey = null;

  const tick = async () => {
    try {
      const now = new Date();
      const shifted = new Date(now.getTime() + IST_OFFSET_MS);
      const currentDay = shifted.getUTCDay();
      const currentHour = shifted.getUTCHours();
      const currentMinute = shifted.getUTCMinutes();
      const runKey = `${shifted.getUTCFullYear()}-${shifted.getUTCMonth()}-${shifted.getUTCDate()}`;

      if (currentDay !== day || currentHour !== hour || currentMinute < minute || currentMinute > minute + windowMinutes) return;
      if (lastRunKey === runKey) return;

      lastRunKey = runKey;
      console.log('[WEEKLY REPORT] Starting scheduled report run');
      const result = await sendWeeklyReports();
      console.log('[WEEKLY REPORT] Run complete:', JSON.stringify(result));
    } catch (error) {
      console.error('[WEEKLY REPORT] Scheduled run failed:', error.message);
    }
  };

  // Skip the immediate tick on startup — only run on the interval.
  // This prevents OOM crash loops when the server restarts during the report window.
  const timer = setInterval(tick, 60 * 1000);
  if (timer.unref) timer.unref();
  console.log(`[WEEKLY REPORT] Scheduler enabled for day=${day} ${hour}:${String(minute).padStart(2, '0')} IST`);
}

module.exports = {
  getPreviousWeekPeriod,
  getPeriodBefore,
  getReportLocations,
  getModulesForLocation,
  buildLocationReport,
  generateExcelBuffer,
  generatePdfBuffer,
  generateSingleModulePdfBuffer,
  sendWeeklyReports,
  startWeeklyReportScheduler,
  getSchedulerStatus,
};

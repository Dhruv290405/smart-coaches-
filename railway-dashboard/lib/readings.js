import { supabaseOld, supabaseAcp } from './supabaseClients';
import { ist } from './time';
import { findDevice } from './modules';
import { hotAxleFilter } from './hotAxle';

// Raw readings for the "whole data" table, one page at a time, ordered by (time, id).
const SOURCES = {
  brakeBinding: {
    client: supabaseOld, table: 'bpc_pressure', tsCol: 'timestamp', filterCol: 'device_id', istLabelled: true,
    cols: 'id,timestamp,bp,bc,fp,cr',
    columns: ['Time (IST)', 'BP (bar)', 'BC (bar)', 'FP (bar)', 'CR (bar)'],
    map: (r) => [ist(r.timestamp, true), r.bp, r.bc, r.fp, r.cr],
  },
  badOdour: {
    client: supabaseAcp, table: 'bad_odour_data', tsCol: 'timestamp', filterCol: 'device_ID', istLabelled: false,
    cols: 'id,timestamp,voc_index,nh3_ppm,methane_ppm,h2s_ppm,temperature,humidity',
    columns: ['Time (IST)', 'VOC Index', 'NH3 (ppm)', 'CH4 (ppm)', 'H2S (ppm)', 'Temp (C)', 'Humidity (%)'],
    map: (r) => [ist(r.timestamp, false), r.voc_index, r.nh3_ppm, r.methane_ppm, r.h2s_ppm, r.temperature, r.humidity],
  },
  acp: {
    client: supabaseAcp, table: 'railway_acp_data', tsCol: 'created_at', filterCol: 'loc_name', istLabelled: false,
    cols: 'id,created_at,coach_no,technical_id,device_id,count_value,msg_type',
    columns: ['Time (IST)', 'Coach', 'Technical ID', 'Device', 'Chain Pull Count', 'Message'],
    map: (r) => [ist(r.created_at, false), r.coach_no, r.technical_id, r.device_id, r.count_value, r.msg_type],
  },
  hotAxle: {
    client: supabaseOld, table: 'hams_data', tsCol: 'created_at', filterCol: 'master_id', istLabelled: false,
    cols: 'id,created_at,device_id,temperature,temp_state,status,battery_status',
    columns: ['Time (IST)', 'Device', 'Temperature (C)', 'Temp State', 'Status', 'Battery'],
    map: (r) => [ist(r.created_at, false), r.device_id, r.temperature, r.temp_state, r.status, r.battery_status],
  },
};

export function readingSource(moduleKey) {
  return SOURCES[moduleKey];
}

export async function readingsPage(moduleKey, deviceId, fromIso, toIso, page, pageSize) {
  const s = SOURCES[moduleKey];
  const client = s.client();
  const filter = moduleKey === 'hotAxle' ? hotAxleFilter(findDevice('hotAxle', deviceId)) : (q) => q.eq(s.filterCol, deviceId);
  const apply = (q) => filter(q).gte(s.tsCol, fromIso).lte(s.tsCol, toIso);
  const table = moduleKey === 'brakeBinding' && deviceId === 'SCBB-SIM-01' ? 'bpc_pressure_sim' : s.table;
  const from = page * pageSize;
  const query = (withCount) => apply(client.from(table).select(s.cols, { count: withCount ? 'exact' : undefined }))
    .order(s.tsCol, { ascending: true }).order('id', { ascending: true })
    .range(from, from + pageSize - 1);
  let { data, error, count } = await query(page === 0);
  // An exact count over millions of rows can hit the database statement timeout;
  // the page then uses the reading count from the report instead.
  if (error && page === 0 && /timeout/i.test(error.message || '')) ({ data, error, count } = await query(false));
  if (error) throw new Error(`${table}: ${error.message}`);
  return {
    columns: s.columns,
    total: count ?? null,
    rows: (data || []).map((r) => ({ id: r.id, cells: s.map(r) })),
  };
}

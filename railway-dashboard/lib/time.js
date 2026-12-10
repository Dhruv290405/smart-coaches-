// All dates the user picks and all times shown are IST.
// Brake tables (bpc_pressure) store India time labelled +00:00; every other
// table stores true UTC. `istLabelled` says which kind a module's column is.
const IST_MS = 5.5 * 3600e3;

function withZone(ts) {
  const s = String(ts);
  return /[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s}Z`;
}

export function ms(ts) {
  return Date.parse(withZone(ts));
}

export function ist(ts, istLabelled) {
  if (ts == null || ts === '') return '';
  const t = ms(ts);
  if (Number.isNaN(t)) return String(ts);
  return new Date(istLabelled ? t : t + IST_MS).toISOString().slice(0, 19).replace('T', ' ');
}

export function isDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
}

// IST calendar days [fromDate 00:00, toDate 23:59:59.999] as query bounds for the column's convention.
export function queryRange(fromDate, toDate, istLabelled) {
  const off = istLabelled ? '+00:00' : '+05:30';
  return { fromIso: `${fromDate}T00:00:00${off}`, toIso: `${toDate}T23:59:59.999${off}` };
}

export function daysBetween(fromDate, toDate) {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400e3) + 1;
}

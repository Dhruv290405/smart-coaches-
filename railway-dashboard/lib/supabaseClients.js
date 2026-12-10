import { createClient } from '@supabase/supabase-js';

const opts = { auth: { persistSession: false, autoRefreshToken: false } };
let oldClient;
let acpClient;

export function supabaseOld() {
  if (!oldClient) oldClient = createClient(process.env.OLD_SUPABASE_URL, process.env.OLD_SUPABASE_SERVICE_ROLE_KEY, opts);
  return oldClient;
}

export function supabaseAcp() {
  if (!acpClient) acpClient = createClient(process.env.ACP_SUPABASE_URL, process.env.ACP_SUPABASE_SERVICE_KEY, opts);
  return acpClient;
}

export async function pool(tasks, limit = 8) {
  const results = new Array(tasks.length);
  let next = 0;
  async function worker() {
    while (next < tasks.length) {
      const k = next++;
      results[k] = await tasks[k]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
}

export async function countRows(client, table, apply) {
  const { count, error } = await apply(client.from(table).select('id', { count: 'exact', head: true }));
  if (error) throw new Error(`${table}: ${error.message}`);
  return count || 0;
}

// Every row in [fromIso, toIso], ordered by (tsCol, id). Offset pages inside time
// slices of ~20k rows: unlike paging with "timestamp > last timestamp", no reading
// is skipped when several readings share one timestamp at a page boundary.
export async function fetchAllRows(client, table, cols, tsCol, fromIso, toIso, apply = (q) => q, { cap = 300000, pageSize = 1000, concurrency = 8 } = {}) {
  const inSlice = (q, a, b, last) => {
    const r = apply(q).gte(tsCol, a);
    return last ? r.lte(tsCol, b) : r.lt(tsCol, b);
  };
  const total = await countRows(client, table, (q) => inSlice(q, fromIso, toIso, true));
  if (!total) return { rows: [], total: 0, capped: false };

  const a = Date.parse(fromIso);
  const b = Date.parse(toIso);
  const n = Math.max(1, Math.ceil(total / 20000));
  const edges = Array.from({ length: n + 1 }, (_, s) => (s === 0 ? fromIso : s === n ? toIso : new Date(a + ((b - a) * s) / n).toISOString()));
  const counts = n === 1
    ? [total]
    : await pool(Array.from({ length: n }, (_, s) => () => countRows(client, table, (q) => inSlice(q, edges[s], edges[s + 1], s === n - 1))), concurrency);

  const tasks = [];
  let planned = 0;
  for (let s = 0; s < n; s++) {
    for (let off = 0; off < counts[s] && planned < cap; off += pageSize, planned += pageSize) {
      const slice = s;
      const o = off;
      tasks.push(async () => {
        const { data, error } = await inSlice(client.from(table).select(cols), edges[slice], edges[slice + 1], slice === n - 1)
          .order(tsCol, { ascending: true })
          .order('id', { ascending: true })
          .range(o, o + pageSize - 1);
        if (error) throw new Error(`${table}: ${error.message}`);
        return data || [];
      });
    }
  }
  const chunks = await pool(tasks, concurrency);
  const seen = new Set();
  const rows = [];
  for (const chunk of chunks) {
    for (const r of chunk) {
      if (!seen.has(r.id)) { seen.add(r.id); rows.push(r); }
    }
  }
  return { rows, total, capped: total > cap };
}

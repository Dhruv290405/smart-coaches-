import { MODULES, MAX_RANGE_DAYS, findDevice } from '../../lib/modules';
import { isDate, queryRange, daysBetween } from '../../lib/time';
import { readingsPage } from '../../lib/readings';

export const config = { maxDuration: 30 };

export default async function handler(req, res) {
  const { module: moduleKey, device, from, to } = req.query;
  const page = Math.max(0, parseInt(req.query.page, 10) || 0);
  const pageSize = Math.min(1000, Math.max(10, parseInt(req.query.pageSize, 10) || 100));
  const m = MODULES[moduleKey];
  if (!m) return res.status(400).json({ error: 'Unknown module' });
  if (!findDevice(moduleKey, device)) return res.status(400).json({ error: 'Unknown device' });
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ error: 'from and to must be dates (YYYY-MM-DD)' });
  const days = daysBetween(from, to);
  if (days < 1 || days > MAX_RANGE_DAYS) return res.status(400).json({ error: 'Invalid date range' });

  try {
    const range = queryRange(from, to, m.istLabelled);
    const data = await readingsPage(moduleKey, device, range.fromIso, range.toIso, page, pageSize);
    res.status(200).json({ page, pageSize, ...data });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Failed to load readings' });
  }
}

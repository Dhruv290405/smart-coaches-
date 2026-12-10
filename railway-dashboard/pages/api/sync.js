// Updates the pre-computed brake binding results. Called daily by Vercel Cron
// (which sends "Authorization: Bearer <CRON_SECRET>"). Needs CRON_SECRET set.
//   GET /api/sync                         -> all brake devices, incremental
//   GET /api/sync?device=X&full=1         -> rebuild one device from its first reading
import { MODULES } from '../../lib/modules';
import { syncBrakeDevice } from '../../lib/brakeSync';

export const config = { maxDuration: 60 };

export default async function handler(req, res) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) return res.status(401).json({ error: 'Unauthorized' });

  const all = MODULES.brakeBinding.devices.map((d) => d.id);
  const devices = req.query.device ? [req.query.device] : all;
  if (devices.some((d) => !all.includes(d))) return res.status(400).json({ error: 'Unknown device' });
  const full = req.query.full === '1';
  const budgetMs = Math.min(10 * 60e3, Math.max(5e3, parseInt(req.query.budgetMs, 10) || 50e3));
  const deadline = Date.now() + budgetMs;

  const results = [];
  for (const d of devices) {
    if (Date.now() >= deadline) { results.push({ device: d, skipped: 'time budget used up, runs next time' }); continue; }
    try {
      results.push(await syncBrakeDevice(d, { full, deadline }));
    } catch (e) {
      results.push({ device: d, error: e.message });
    }
  }
  res.status(200).json({ results });
}

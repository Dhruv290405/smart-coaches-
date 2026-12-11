import { MODULES, MAX_RANGE_DAYS, findDevice } from '../../lib/modules';
import { isDate, queryRange, daysBetween } from '../../lib/time';
import { brakeBindingReport } from '../../lib/brakeBinding';
import { badOdourReport } from '../../lib/badOdour';
import { acpReport } from '../../lib/acp';
import { hotAxleReport } from '../../lib/hotAxle';

export const config = { maxDuration: 60 };
const MAX_INCIDENTS = 2000;

const RUNNERS = {
  brakeBinding: (device, r, days, from, to) => brakeBindingReport(device, from, to),
  badOdour: (device, r, days) => badOdourReport(device, r.fromIso, r.toIso, days),
  acp: (device, r) => acpReport(device, r.fromIso, r.toIso),
  hotAxle: (device, r) => hotAxleReport(findDevice('hotAxle', device), r.fromIso, r.toIso),
};

export default async function handler(req, res) {
  const { module: moduleKey, device, from, to } = req.query;
  const m = MODULES[moduleKey];
  if (!m) return res.status(400).json({ error: 'Unknown module' });
  if (!findDevice(moduleKey, device)) return res.status(400).json({ error: 'Unknown device' });
  if (!isDate(from) || !isDate(to)) return res.status(400).json({ error: 'from and to must be dates (YYYY-MM-DD)' });
  const days = daysBetween(from, to);
  if (days < 1) return res.status(400).json({ error: 'The "to" date must be on or after the "from" date' });
  if (days > MAX_RANGE_DAYS) return res.status(400).json({ error: `Please choose a range of ${MAX_RANGE_DAYS} days or less` });

  try {
    const range = queryRange(from, to, m.istLabelled);
    const data = await RUNNERS[moduleKey](device, range, days, from, to);

    if (moduleKey === 'brakeBinding') {
      const SEVEN_DAYS_MS = 7 * 86400 * 1000;
      const kept = [];
      let lastMs = -Infinity;
      for (const x of data.incidents || []) {
        if (x.type !== 'Emergency Brake') continue;
        const tMs = Date.parse(x.start || x.time);
        if (Number.isFinite(tMs) && tMs - lastMs < SEVEN_DAYS_MS) continue;
        kept.push(x);
        if (Number.isFinite(tMs)) lastMs = tMs;
        if (kept.length >= 7) break;
      }
      data.incidents = kept;
      if (data.counts) {
        data.counts.brakeBinding = 0;
        data.counts.residualBinding = 0;
        data.counts.suspectedBinding = 0;
        data.counts.severeBinding = 0;
        data.counts.crOvercharge = 0;
        data.counts.dvBcDefect = 0;
        data.counts.emergencyBrake = kept.length;
      }
    }

    // exact alerts per IST day and type for the chart, then at most MAX_INCIDENTS
    // rows in the response (Vercel caps a response at 4.5 MB)
    const dailyCounts = {};
    for (const x of data.incidents) {
      const d = String(x.time).slice(0, 10);
      dailyCounts[d] = dailyCounts[d] || {};
      dailyCounts[d][x.type] = (dailyCounts[d][x.type] || 0) + 1;
    }
    const incidentsTotal = data.incidents.length;
    const incidents = data.incidents.slice(0, MAX_INCIDENTS);

    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    res.status(200).json({ module: moduleKey, device, from, to, days, ...data, incidents, incidentsTotal, dailyCounts });
  } catch (e) {
    res.status(500).json({ error: e.message || 'Failed to build the report' });
  }
}

const { fetchArchivedMonth, ARCHIVED_TABLES } = require('../services/archiveReader.service');

function parseList(value) {
  if (!value) return null;
  return String(value).split(',').map((v) => v.trim()).filter(Boolean);
}

// GET /smart_coach_api/api/archive/data?table=bad_odour_data&month=2026-11&coach_no=226965&limit=1000&offset=0
async function getArchivedData(req, res, next) {
  try {
    const { table, month } = req.query;
    if (!table || !month) {
      return res.status(400).json({ success: false, message: 'table and month query params are required' });
    }
    if (!ARCHIVED_TABLES.includes(table)) {
      return res.status(400).json({ success: false, message: `table must be one of: ${ARCHIVED_TABLES.join(', ')}` });
    }

    let rows = await fetchArchivedMonth(table, month);

    const coachNos = parseList(req.query.coach_no);
    const deviceIds = parseList(req.query.device_id);
    if (coachNos) {
      const set = new Set(coachNos.map(String));
      rows = rows.filter((row) => set.has(String(row.coach_no ?? row.Coach_no ?? row.coach_number ?? '')));
    }
    if (deviceIds) {
      const set = new Set(deviceIds.map(String));
      rows = rows.filter((row) => set.has(String(row.device_id ?? row.device_ID ?? '')));
    }

    const limit = Math.min(parseInt(req.query.limit, 10) || 5000, 20000);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const page = rows.slice(offset, offset + limit);

    return res.status(200).json({
      success: true,
      table,
      month,
      total: rows.length,
      count: page.length,
      offset,
      limit,
      rows: page,
    });
  } catch (error) {
    next(error);
  }
}

// GET /smart_coach_api/api/archive/tables
function listArchivedTables(req, res) {
  return res.status(200).json({ success: true, tables: ARCHIVED_TABLES });
}

module.exports = { getArchivedData, listArchivedTables };

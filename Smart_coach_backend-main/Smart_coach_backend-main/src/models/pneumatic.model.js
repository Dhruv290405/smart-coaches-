const db = require('../config/rdsDb');
const rbac = require('../utils/rbac');

const PNEUMATIC_COLUMNS_BP = ['timestamp', 'bp', 'fp', 'cr', 'bc', 'brake_status', 'brake_duration', 'brake_fault', 'coach_no', 'device_id', 'brake_applied_time', 'brake_released_time'];
const PRESSURE_COLUMNS_PL = ['timestamp', 'bp_pressure', 'coach_number', 'device_id', 'brake_applied_time', 'brake_released_time'];

function normalizeRow(row) {
    if (!row) return row;
    if (row.coach_number && !row.coach_no) {
        row.coach_no = row.coach_number;
    }
    if (row.bp_pressure != null && row.bp == null) {
        row.bp = row.bp_pressure;
    }
    return row;
}

const MAX_HISTORY_ROWS = 50000;

function getDateBounds(fromDate, toDate) {
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
    let start = null;
    let endInclusive = null;
    let endExclusive = null;

    if (fromDate) {
        const value = String(fromDate).trim();
        const parsed = new Date(dateOnly.test(value) ? `${value}T00:00:00+05:30` : value);
        if (!Number.isNaN(parsed.getTime())) start = parsed.toISOString();
    }

    if (toDate) {
        const value = String(toDate).trim();
        const parsed = new Date(dateOnly.test(value) ? `${value}T00:00:00+05:30` : value);
        if (!Number.isNaN(parsed.getTime())) {
            if (dateOnly.test(value)) {
                parsed.setUTCDate(parsed.getUTCDate() + 1);
                endExclusive = parsed.toISOString();
            } else {
                endInclusive = parsed.toISOString();
            }
        }
    }

    return { start, endInclusive, endExclusive };
}

// Project 2's coaches_railway was migrated to RDS as "p2_coaches_railway" because
// RDS already holds a Project 1 table of the same name. Try P2 first, then fall
// back to Project 1's table (matches the pre-migration 2-tier cascade).
async function fetchCoachLocations() {
    let rows = [];
    try {
        const r = await db.query('SELECT "device_id", "Location" FROM "p2_coaches_railway"');
        rows = r.rows;
    } catch (e) { /* ignore */ }
    if (!rows || rows.length === 0) {
        try {
            const r2 = await db.query('SELECT "device_id", "Location" FROM "coaches_railway"');
            rows = r2.rows;
        } catch (e) { /* ignore */ }
    }
    return rows || [];
}

const Pneumatic = {

    getLatestReading: async (deviceId = null, user = null, limit = 10, offset = 0, fromDate = null, toDate = null) => {
        try {
            const finalLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), MAX_HISTORY_ROWS);
            const finalOffset = Math.max(parseInt(offset, 10) || 0, 0);
            const rowLimit = Math.min(finalOffset + finalLimit, MAX_HISTORY_ROWS);
            const dateBounds = getDateBounds(fromDate, toDate);

            let authorizedDeviceIds = null;

            if (user && !rbac.isUnrestrictedUser(user)) {
                const userLoc = rbac.getUserLocation(user);
                if (!userLoc) return [];

                const allowedCoachRows = await fetchCoachLocations();

                const normUserLoc = String(userLoc).trim().toLowerCase();
                const matchesLoc = (loc) => {
                    if (!loc) return false;
                    const normLoc = String(loc).trim().toLowerCase();
                    if (
                        (normLoc.includes('kolkata') || normLoc.includes('kolkatta') || normLoc.includes('howrah')) &&
                        (normUserLoc.includes('kolkata') || normUserLoc.includes('kolkatta') || normUserLoc.includes('howrah'))
                    ) return true;
                    return (
                        normLoc === normUserLoc ||
                        normLoc.startsWith(`${normUserLoc}_`) ||
                        normLoc.startsWith(`${normUserLoc} `) ||
                        normUserLoc.startsWith(`${normLoc}_`) ||
                        normUserLoc.startsWith(`${normLoc} `)
                    );
                };

                authorizedDeviceIds = allowedCoachRows
                    .filter(c => matchesLoc(c.Location))
                    .map(c => c.device_id)
                    .filter(Boolean);

                if (authorizedDeviceIds.length === 0) return [];
                if (deviceId && !authorizedDeviceIds.includes(deviceId)) return [];
            }

            const buildConds = (params) => {
                const conds = [];
                if (deviceId) { params.push(deviceId); conds.push(`"device_id" = $${params.length}`); }
                if (authorizedDeviceIds) {
                    const ph = authorizedDeviceIds.map(d => { params.push(d); return `$${params.length}`; });
                    conds.push(`"device_id" IN (${ph.join(', ')})`);
                }
                if (dateBounds.start) { params.push(dateBounds.start); conds.push(`"timestamp" >= $${params.length}`); }
                if (dateBounds.endExclusive) { params.push(dateBounds.endExclusive); conds.push(`"timestamp" < $${params.length}`); }
                else if (dateBounds.endInclusive) { params.push(dateBounds.endInclusive); conds.push(`"timestamp" <= $${params.length}`); }
                return conds;
            };

            let data = null;

            try {
                const params = [];
                const conds = buildConds(params);
                let sql = `SELECT ${PNEUMATIC_COLUMNS_BP.map(c => `"${c}"`).join(', ')} FROM "bpc_pressure"`;
                if (conds.length) sql += ` WHERE ${conds.join(' AND ')}`;
                params.push(rowLimit);
                sql += ` ORDER BY "timestamp" DESC LIMIT $${params.length}`;
                const { rows } = await db.query(sql, params);
                if (rows && rows.length > 0) data = rows.map(normalizeRow);
            } catch (e) {
                console.warn('bpc_pressure query error:', e.message);
            }

            if (!data) {
                try {
                    const fbParams = [];
                    const fbConds = buildConds(fbParams);
                    let fbSql = `SELECT ${PRESSURE_COLUMNS_PL.map(c => `"${c}"`).join(', ')} FROM "pressure_logs"`;
                    if (fbConds.length) fbSql += ` WHERE ${fbConds.join(' AND ')}`;
                    fbParams.push(rowLimit);
                    fbSql += ` ORDER BY "timestamp" DESC LIMIT $${fbParams.length}`;
                    const { rows: fbRows } = await db.query(fbSql, fbParams);
                    data = (fbRows || []).map(normalizeRow);
                } catch (fbErr) {
                    console.warn("pressure_logs fallback error:", fbErr.message);
                }
            }

            if (!data || data.length === 0) return [];
            data.sort((a, b) => new Date(b.timestamp || 0) - new Date(a.timestamp || 0));
            return data.slice(finalOffset, finalOffset + finalLimit);

        } catch (err) {
            console.error("Model Error [getLatestReading]:", err.message);
            return [];
        }
    },

    getHistory: async (limit = 30, user = null) => {
        try {
            const finalLimit = Math.max(parseInt(limit, 10) || 30, 1);
            let data = null;

            try {
                const { rows } = await db.query(
                    `SELECT "timestamp", "bp", "fp", "cr", "bc", "brake_status", "device_id" FROM "bpc_pressure" ORDER BY "timestamp" DESC LIMIT $1`,
                    [finalLimit]
                );
                if (rows && rows.length > 0) data = rows.map(normalizeRow);
            } catch (e) {
                console.warn('bpc_pressure getHistory error:', e.message);
            }

            if (!data) {
                try {
                    const { rows: fbData } = await db.query(
                        'SELECT "timestamp", "bp_pressure", "device_id", "coach_number" AS "coach_no" FROM "pressure_logs" ORDER BY "timestamp" DESC LIMIT $1',
                        [finalLimit]
                    );
                    data = (fbData || []).map(normalizeRow);
                } catch (fbErr) {
                    console.warn("pressure_logs fallback error:", fbErr.message);
                }
            }

            if (!data || data.length === 0) return [];

            if (user && user.role_id !== 1) {
                const userLoc = user.division_name || user.region_name;
                if (userLoc) {
                    const allowedDevices = await fetchCoachLocationsByLoc(userLoc);
                    if (allowedDevices && allowedDevices.length > 0) {
                        const deviceIds = allowedDevices.map(d => d.device_id);
                        data = data.filter(r => deviceIds.includes(r.device_id));
                    } else {
                        return [];
                    }
                }
            }

            data.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            return data.slice(0, finalLimit);
        } catch (err) {
            console.error("Model Error [getHistory]:", err.message);
            return [];
        }
    }
};

async function fetchCoachLocationsByLoc(userLoc) {
    let rows = [];
    try {
        const r = await db.query('SELECT "device_id" FROM "p2_coaches_railway" WHERE "Location" ILIKE $1', [userLoc]);
        rows = r.rows;
    } catch (e) { /* ignore */ }
    if (!rows || rows.length === 0) {
        try {
            const r2 = await db.query('SELECT "device_id" FROM "coaches_railway" WHERE "Location" ILIKE $1', [userLoc]);
            rows = r2.rows;
        } catch (e) { /* ignore */ }
    }
    return rows || [];
}

module.exports = Pneumatic;

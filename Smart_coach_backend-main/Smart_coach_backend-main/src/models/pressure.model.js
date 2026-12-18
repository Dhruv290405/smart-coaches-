const db = require("../config/rdsDb");

class PressureModel {
    async saveDynamicLog(data) {
        const { data: inserted } = await db.insert('pressure_logs', data);
        if (!inserted || !inserted[0]) throw new Error("Insert returned no data");
        return inserted[0].id;
    }

    async getLatestData(deviceId = null, limit = 10000, authorizedCoaches = null, authorizedTrains = null) {
        if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
        if (authorizedTrains !== null && authorizedTrains.length === 0) return [];

        let where = [];
        let params = [];
        let idx = 1;

        if (deviceId) { where.push(`"device_id" = $${idx++}`); params.push(deviceId); }

        if (authorizedCoaches !== null && authorizedCoaches.length > 0) {
            const ph = authorizedCoaches.map(() => `$${idx++}`);
            where.push(`"coach_number" IN (${ph.join(',')})`);
            params.push(...authorizedCoaches);
        }

        if (authorizedTrains !== null && authorizedTrains.length > 0) {
            const trainStrs = authorizedTrains.map(String);
            const ph = trainStrs.map(() => `$${idx++}`);
            where.push(`"train_number" IN (${ph.join(',')})`);
            params.push(...trainStrs);
        }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
        params.push(limit);

        const { rows } = await db.query(
            `SELECT * FROM "pressure_logs" ${whereClause} ORDER BY "timestamp" DESC LIMIT $${idx}`, params
        );
        return rows || [];
    }

    async getDashboardStatus(authorizedCoaches = null, authorizedTrains = null) {
        const { rows: data } = await db.query('SELECT * FROM get_latest_per_coach()');
        let results = data || [];

        if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
        if (authorizedTrains !== null && authorizedTrains.length === 0) return [];

        if (authorizedCoaches !== null && authorizedCoaches.length > 0) {
            results = results.filter(r => authorizedCoaches.includes(r.coach_number));
        }
        if (authorizedTrains !== null && authorizedTrains.length > 0) {
            const allowed = new Set(authorizedTrains.map(String));
            results = results.filter(r => r.train_number != null && allowed.has(String(r.train_number)));
        }

        return results;
    }

    async getFilteredHistory(filters) {
        const { coachNumber, startDate, endDate, limit = 10, offset = 0 } = filters;

        let where = [];
        let params = [];
        let idx = 1;

        if (coachNumber) { where.push(`"coach_number" = $${idx++}`); params.push(coachNumber); }
        if (startDate && endDate) {
            where.push(`"timestamp" >= $${idx++}`); params.push(`${startDate} 00:00:00`);
            where.push(`"timestamp" <= $${idx++}`); params.push(`${endDate} 23:59:59`);
        } else if (startDate) {
            where.push(`"timestamp" >= $${idx++}`); params.push(`${startDate} 00:00:00`);
        }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

        const countRes = await db.query(`SELECT COUNT(*)::int AS total FROM "pressure_logs" ${whereClause}`, params);
        const total = countRes.rows[0] ? countRes.rows[0].total : 0;

        const lim = parseInt(limit);
        const off = parseInt(offset);
        params.push(lim);
        params.push(off);

        const { rows } = await db.query(
            `SELECT * FROM "pressure_logs" ${whereClause} ORDER BY "timestamp" DESC LIMIT $${idx++} OFFSET $${idx++}`, params
        );

        return { data: rows || [], total };
    }
}

module.exports = new PressureModel();

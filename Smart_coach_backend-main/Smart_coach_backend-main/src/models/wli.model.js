const db = require("../config/rdsDb");

class WliModel {
    async saveDynamicLog(data) {
        try {
            const cols = Object.keys(data);
            const vals = cols.map(c => data[c]);
            const ph = cols.map((_, i) => `$${i + 1}`);
            const { rows } = await db.query(
                `INSERT INTO "wli_logs" (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${ph.join(', ')}) RETURNING *`,
                vals
            );
            if (!rows || !rows[0]) throw new Error("Insert returned no data");
            return rows[0].id;
        } catch (err) {
            console.error("WLI Model Error:", err.message);
            throw err;
        }
    }

    async getHistoryForDevice({ deviceId, coachId, since, limit = 5000 } = {}) {
        try {
            const params = [];
            const conditions = [];
            if (deviceId) { params.push(deviceId); conditions.push(`"device_id" = $${params.length}`); }
            else if (coachId) { params.push(coachId); conditions.push(`"coach_id" = $${params.length}`); }
            if (since) { params.push(since); conditions.push(`"timestamp" >= $${params.length}`); }
            let sql = 'SELECT * FROM "wli_logs"';
            if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
            params.push(limit);
            sql += ` ORDER BY "timestamp" ASC LIMIT $${params.length}`;
            const { rows } = await db.query(sql, params);
            return rows || [];
        } catch (err) {
            console.error("WLI History Error:", err.message);
            throw err;
        }
    }

    async getLatestStatusForAllCoaches(authorizedCoaches = null) {
        try {
            const { rows: data } = await db.query('SELECT * FROM "get_latest_wli_per_device"()');
            let results = data || [];
            if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
            if (authorizedCoaches !== null && authorizedCoaches.length > 0) {
                results = results.filter(r => authorizedCoaches.includes(r.coach_name));
            }
            return results;
        } catch (err) {
            console.error("WLI Dashboard Error:", err.message);
            throw err;
        }
    }
}

module.exports = new WliModel();

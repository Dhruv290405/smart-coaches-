const db = require("../config/rdsDb");

class FsdsModel {
    async saveDynamicLog(data) {
        try {
            const { data: inserted } = await db.insert('fsds_logs', data);
            return inserted?.[0]?.id;
        } catch (err) {
            console.error("FSDS Model Error:", err.message);
            throw err;
        }
    }

    async getLogs({ limit, offset, trainNo, locName } = {}) {
        const params = [];
        const conditions = [];
        if (trainNo) { params.push(`%${trainNo}%`); conditions.push(`"loc_name" ILIKE $${params.length}`); }
        if (locName) { params.push(`%${locName}%`); conditions.push(`"loc_name" ILIKE $${params.length}`); }
        let sql = 'SELECT * FROM "fsds_logs"';
        if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
        sql += ' ORDER BY "timestamp" DESC';
        if (limit) { params.push(limit); sql += ` LIMIT $${params.length}`; }
        if (offset) { params.push(offset); sql += ` OFFSET $${params.length}`; }
        const { rows } = await db.query(sql, params);
        return rows || [];
    }
}

module.exports = new FsdsModel();

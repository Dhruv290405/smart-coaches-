const db = require("../config/rdsDb");

class HotAxleModel {
    async saveDynamicLog(data) {
        try {
            const cols = Object.keys(data);
            const vals = cols.map(c => data[c]);
            const ph = cols.map((_, i) => `$${i + 1}`);
            const { rows } = await db.query(
                `INSERT INTO "hot_axle_logs" (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${ph.join(', ')}) RETURNING *`,
                vals
            );
            if (!rows || !rows[0]) throw new Error("Insert returned no data");
            return rows[0].id;
        } catch (err) {
            console.error("Database Dynamic Insert Error:", err.message);
            throw err;
        }
    }

    async getData(deviceId, limit, authorizedCoaches = null) {
        try {
            if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
            const params = [];
            const conditions = [];
            if (deviceId) { params.push(deviceId); conditions.push(`"device_id" = $${params.length}`); }
            if (authorizedCoaches && authorizedCoaches.length > 0) {
                const ph = authorizedCoaches.map(c => { params.push(c); return `$${params.length}`; });
                conditions.push(`"coach_number" IN (${ph.join(', ')})`);
            }
            let sql = 'SELECT * FROM "hot_axle_logs"';
            if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
            params.push(limit);
            sql += ` ORDER BY "id" DESC LIMIT $${params.length}`;
            const { rows } = await db.query(sql, params);
            return rows;
        } catch (err) {
            console.error("Database Select Error:", err.message);
            throw err;
        }
    }

    async getHistoryData({ deviceId, coachNumber, startDate, endDate, limit, offset, authorizedCoaches = null }) {
        try {
            if (authorizedCoaches !== null && authorizedCoaches.length === 0) return { data: [], total: 0 };
            const params = [];
            const conditions = [];
            if (deviceId && deviceId !== 'All') { params.push(deviceId); conditions.push(`"device_id" = $${params.length}`); }
            if (coachNumber && coachNumber !== 'All') { params.push(coachNumber); conditions.push(`"coach_number" = $${params.length}`); }
            if (authorizedCoaches && authorizedCoaches.length > 0) {
                const ph = authorizedCoaches.map(c => { params.push(c); return `$${params.length}`; });
                conditions.push(`"coach_number" IN (${ph.join(', ')})`);
            }
            const where = conditions.length ? ` WHERE ${conditions.join(' AND ')}` : '';
            const countRes = await db.query(`SELECT COUNT(*) FROM "hot_axle_logs"${where}`, params.slice());
            const total = parseInt(countRes.rows[0].count, 10);
            params.push(parseInt(limit));
            const sql = `SELECT * FROM "hot_axle_logs"${where} ORDER BY "id" DESC LIMIT $${params.length}`;
            const { rows } = await db.query(sql, params);
            return { data: rows, total };
        } catch (err) {
            console.error("History Model Error:", err.message);
            throw err;
        }
    }

    async getFilterOptions() {
        try {
            const { rows: data } = await db.query('SELECT "device_id", "coach_type", "owning_rly", "coach_number", "train_no" FROM "hot_axle_logs"');
            const deviceIds = [...new Set((data || []).map(r => r.device_id).filter(Boolean))].sort();
            const coachTypes = [...new Set((data || []).map(r => r.coach_type).filter(Boolean))].sort();
            const owningRlys = [...new Set((data || []).map(r => r.owning_rly).filter(Boolean))].sort();
            const trainNos = [...new Set((data || []).filter(r => r.coach_type !== 'HAMS').map(r => r.train_no).filter(Boolean))].sort();
            const coachNumbers = [...new Set((data || []).map(r => r.coach_number).filter(Boolean))].sort();
            return { deviceIds, coachTypes, owningRlys, trainNos, coachNumbers };
        } catch (err) {
            console.error("Filter Options Error:", err.message);
            throw err;
        }
    }

    async getLatestStatusForAllCoaches(filters = {}, authorizedCoaches = null) {
        try {
            if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
            const { rows: data } = await db.query('SELECT * FROM "get_latest_per_device"()');
            let result = data || [];
            if (authorizedCoaches && authorizedCoaches.length > 0) {
                result = result.filter(r => authorizedCoaches.includes(r.coach_number));
            }
            if (filters.trainNo && filters.trainNo !== 'All Trains') {
                result = result.filter(r => r.train_no?.toString() === filters.trainNo);
            }
            if (filters.deviceId) result = result.filter(r => r.device_id === filters.deviceId);
            if (filters.coachType && filters.coachType !== 'All Types') {
                result = result.filter(r => r.coach_type === filters.coachType);
            }
            if (filters.owningRly && filters.owningRly !== 'All Railways') {
                result = result.filter(r => r.owning_rly === filters.owningRly);
            }
            if (filters.coachNumber && filters.coachNumber !== 'All Coach Numbers') {
                result = result.filter(r => r.coach_number === filters.coachNumber);
            }
            return result;
        } catch (err) {
            console.error("Dashboard Status Error:", err.message);
            throw err;
        }
    }
}

module.exports = new HotAxleModel();

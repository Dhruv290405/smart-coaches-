const db = require("../config/rdsDb");

const ServiceRequestModel = {
    async create(data) {
        const { data: result } = await db.insert("service_requests", {
            train_no: data.train_no, coach_no: data.coach_no, seat_berth: data.seat_berth,
            service_type: data.service_type, description: data.description || null,
            passenger_name: data.passenger_name || null, passenger_phone: data.passenger_phone || null,
            status: "pending"
        });
        return result[0];
    },

    async getAll({ status, limit = 50, offset = 0, dateFrom, dateTo } = {}) {
        let where = [];
        let params = [];
        let idx = 1;

        if (status) { where.push(`"status" = $${idx++}`); params.push(status); }
        if (dateFrom) { where.push(`"created_at" >= $${idx++}`); params.push(dateFrom); }
        if (dateTo) { where.push(`"created_at" <= $${idx++}`); params.push(dateTo); }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';

        const countRes = await db.query(`SELECT COUNT(*)::int AS count FROM "service_requests" ${whereClause}`, params);
        const count = countRes.rows[0] ? countRes.rows[0].count : 0;

        params.push(limit);
        params.push(offset);
        const { rows } = await db.query(
            `SELECT * FROM "service_requests" ${whereClause} ORDER BY "created_at" DESC LIMIT $${idx++} OFFSET $${idx++}`, params
        );

        return { data: rows || [], count };
    },

    async getById(id) {
        const { rows } = await db.query('SELECT * FROM "service_requests" WHERE "id" = $1 LIMIT 1', [id]);
        return rows[0] || null;
    },

    async updateStatus(id, status, updatedBy, resolutionNotes) {
        const updateData = { status, updated_at: new Date().toISOString() };
        if (status === "resolved") {
            updateData.resolved_by = updatedBy || null;
            updateData.resolved_at = new Date().toISOString();
            updateData.resolution_notes = resolutionNotes || null;
        }

        const cols = Object.keys(updateData);
        const vals = Object.values(updateData);
        const setClause = cols.map((c, i) => `"${c}" = $${i + 1}`).join(', ');
        vals.push(id);

        const { rows } = await db.query(
            `UPDATE "service_requests" SET ${setClause} WHERE "id" = $${vals.length} RETURNING *`, vals
        );
        return rows[0] || null;
    },

    async getReportSummary({ dateFrom, dateTo } = {}) {
        let where = [];
        let params = [];
        let idx = 1;

        if (dateFrom) { where.push(`"created_at" >= $${idx++}`); params.push(dateFrom); }
        if (dateTo) { where.push(`"created_at" <= $${idx++}`); params.push(dateTo); }

        const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
        const { rows } = await db.query(`SELECT * FROM "service_requests" ${whereClause} ORDER BY "created_at" DESC`, params);

        const data = rows || [];
        const totalCount = data.length;
        const pendingCount = data.filter(r => r.status === "pending").length;
        const inProgressCount = data.filter(r => r.status === "in_progress").length;
        const resolvedCount = data.filter(r => r.status === "resolved").length;

        const byServiceType = {};
        data.forEach(r => { const key = r.service_type || "unknown"; byServiceType[key] = (byServiceType[key] || 0) + 1; });

        const byDay = {};
        data.forEach(r => {
            const day = (r.created_at || "").slice(0, 10);
            if (day) {
                if (!byDay[day]) byDay[day] = { total: 0, pending: 0, resolved: 0 };
                byDay[day].total++;
                if (r.status === "pending") byDay[day].pending++;
                if (r.status === "resolved") byDay[day].resolved++;
            }
        });

        const avgResolutionTime = (() => {
            const resolved = data.filter(r => r.resolved_at && r.created_at);
            if (resolved.length === 0) return null;
            const totalMs = resolved.reduce((sum, r) => sum + (new Date(r.resolved_at) - new Date(r.created_at)), 0);
            return Math.round(totalMs / resolved.length / (1000 * 60 * 60) * 10) / 10;
        })();

        return { totalCount, pendingCount, inProgressCount, resolvedCount, byServiceType, byDay, avgResolutionHours: avgResolutionTime, requests: data };
    }
};

module.exports = ServiceRequestModel;

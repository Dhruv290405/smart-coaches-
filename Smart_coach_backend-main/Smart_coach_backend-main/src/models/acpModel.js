const db = require('../config/rdsDb');

const TABLE = 'railway_acp_data';

const toIST = (d) => {
    if (!d) return null;
    const date = new Date(d);
    const ist = new Date(date.getTime() + 5.5 * 60 * 60 * 1000);
    const y = ist.getUTCFullYear();
    const m = String(ist.getUTCMonth() + 1).padStart(2, '0');
    const day = String(ist.getUTCDate()).padStart(2, '0');
    const h = String(ist.getUTCHours()).padStart(2, '0');
    const min = String(ist.getUTCMinutes()).padStart(2, '0');
    const s = String(ist.getUTCSeconds()).padStart(2, '0');
    return `${y}-${m}-${day} ${h}:${min}:${s}`;
};

const extractCoachNo = (assetName) => {
    if (!assetName) return null;
    const parts = assetName.split(' ');
    if (parts.length >= 4 && parts[2] === 'ACP') return parts[1];
    return assetName;
};

const AcpModel = {
    updateLiveStatus: async (data, type) => {
        console.log("updateLiveStatus called (ACP Supabase)");
    },

    getBlockedCoaches: async () => [],

    saveLatestHeartbeat: async (data) => {
        console.log("saveLatestHeartbeat called (ACP Supabase)");
    },

    getAllLogs: async () => {
        try {
            const { rows } = await db.query(
                `SELECT id, loc_name, asset_name, msg_type, metric_timestamp, count_value, totalized_count, device_id, created_at
                 FROM "${TABLE}"
                 WHERE loc_name IS NOT NULL AND asset_name IS NOT NULL AND msg_type = $1
                 ORDER BY created_at DESC
                 LIMIT 100`,
                ['METRICS']
            );

            return (rows || []).map(row => ({
                log_id: row.id,
                last_updated: row.created_at,
                raw_asset_name: row.asset_name || null,
                acp_status: row.count_value ?? 0,
                total_count: row.totalized_count ?? 0,
                train_location: row.loc_name,
                train_no: row.loc_name,
                comm_coach_no: extractCoachNo(row.asset_name),
                tech_coach_no: extractCoachNo(row.asset_name),
                device_id: row.device_id || 'N/A',
                power_car_no: null
            }));
        } catch (error) {
            console.error("Error in AcpModel.getAllLogs:", error.message);
            throw error;
        }
    },

    getTrainByMapping: async () => null,

    saveHeartbeat: async (data) => {
        // Data is written directly by IoT pipeline to railway_acp_data
        console.log("saveHeartbeat called — no-op (data arrives via IoT pipeline)");
    },

    saveCriticalEvent: async (data) => {
        // Data is written directly by IoT pipeline to railway_acp_data
        console.log("saveCriticalEvent called — no-op (data arrives via IoT pipeline)");
    },

    getUniqueTrains: async () => {
        try {
            const { rows } = await db.query(
                `SELECT loc_name FROM "${TABLE}" WHERE loc_name IS NOT NULL AND msg_type = $1`,
                ['METRICS']
            );
            let names = (rows || []).map(r => r.loc_name).filter(Boolean);
            if (names.length < 2) {
                const { rows: d2 } = await db.query(
                    `SELECT loc_name, asset_name, metric_timestamp FROM "${TABLE}"
                     WHERE loc_name IS NOT NULL AND asset_name IS NOT NULL AND msg_type = $1
                     ORDER BY metric_timestamp DESC`,
                    ['METRICS']
                );
                if (d2) {
                    const latest = {};
                    for (const row of d2) {
                        const cn = extractCoachNo(row.asset_name);
                        if (cn && row.loc_name && !latest[cn]) {
                            latest[cn] = row.loc_name;
                        }
                    }
                    names = Object.values(latest);
                }
            }
            const unique = [...new Set(names.filter(Boolean))].sort();
            return unique.map(loc => ({ train_no: loc }));
        } catch (error) {
            console.error("Error fetching unique trains:", error.message);
            return [];
        }
    },

    getCoachTypesByTrain: async (trainNo) => {
        try {
            const params = ['METRICS'];
            let sql = `SELECT asset_name FROM "${TABLE}" WHERE asset_name IS NOT NULL AND msg_type = $1`;
            if (trainNo) {
                params.push(trainNo);
                sql += ` AND loc_name = $${params.length}`;
            }
            const { rows } = await db.query(sql, params);
            const unique = [...new Set((rows || []).map(r => extractCoachNo(r.asset_name)).filter(Boolean))];
            return unique.map(v => ({ comm_coach_no: v }));
        } catch (error) {
            console.error("Error fetching coach types:", error.message);
            return [];
        }
    },

    getCoachNumbers: async (trainNo, coachType) => {
        try {
            const params = ['METRICS'];
            let sql = `SELECT asset_name FROM "${TABLE}" WHERE asset_name IS NOT NULL AND msg_type = $1`;
            if (trainNo) {
                params.push(trainNo);
                sql += ` AND loc_name = $${params.length}`;
            }
            if (coachType && coachType.trim()) {
                const { rows } = await db.query(sql, params);
                const filtered = (rows || []).filter(r => extractCoachNo(r.asset_name) === coachType);
                const unique = [...new Set(filtered.map(r => extractCoachNo(r.asset_name)).filter(Boolean))];
                return unique.map(v => ({ tech_coach_no: v }));
            }
            const { rows } = await db.query(sql, params);
            const unique = [...new Set((rows || []).map(r => extractCoachNo(r.asset_name)).filter(Boolean))];
            return unique.map(v => ({ tech_coach_no: v }));
        } catch (error) {
            console.error("Error fetching coach numbers:", error.message);
            return [];
        }
    },

    getSummaryLogs: async () => {
        try {
            const { rows: data } = await db.query(
                `SELECT id, loc_name, asset_name, msg_type, metric_timestamp, count_value, totalized_count, device_id, created_at
                 FROM "${TABLE}"
                 WHERE loc_name IS NOT NULL AND asset_name IS NOT NULL AND msg_type = $1
                 ORDER BY created_at DESC`,
                ['METRICS']
            );

            if (!data || data.length === 0) return [];

            const grouped = {};
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);

            for (const row of data) {
                const coachNo = extractCoachNo(row.asset_name);
                if (!coachNo) continue;
                const key = `${row.loc_name}|${coachNo}`;
                if (!grouped[key]) {
                    grouped[key] = { latest: row, todayCount: 0, totalCount: 0, loc_name: row.loc_name, coach_no: coachNo };
                }
                grouped[key].totalCount++;
                const ts = new Date(row.created_at);
                if (ts >= todayStart) {
                    grouped[key].todayCount++;
                }
            }

            return Object.values(grouped).map((g) => ({
                train_no: g.loc_name || 'Unknown',
                comm_coach_no: g.coach_no,
                tech_coach_no: g.coach_no,
                device_id: g.latest.device_id || 'N/A',
                last_heartbeat: toIST(g.latest.metric_timestamp || g.latest.created_at),
                last_trigger: null,
                today_count: g.todayCount,
                total_count: g.totalCount,
                acp_status: String(g.latest.count_value ?? 0),
                totalized_count: g.latest.totalized_count ?? 0,
                train_location: g.loc_name || null,
                status: g.todayCount > 0 ? 'Active' : 'Inactive',
                fsds_status: null,
                fsds_bypass: null,
                fsds_timestamp: null
            }));
        } catch (error) {
            console.error("Error in getSummaryLogs:", error.message);
            throw error;
        }
    },

    getCoachAcpHistory: async (techCoachNo, startDate, endDate, limit = 10000, offset = 0) => {
        try {
            const params = ['METRICS'];
            let sql = `SELECT id, loc_name, asset_name, msg_type, metric_timestamp, count_value, device_id, created_at
                       FROM "${TABLE}"
                       WHERE asset_name IS NOT NULL AND msg_type = $1`;

            if (startDate && endDate) {
                params.push(`${startDate}T00:00:00Z`);
                sql += ` AND metric_timestamp >= $${params.length}`;
                params.push(`${endDate}T23:59:59Z`);
                sql += ` AND metric_timestamp <= $${params.length}`;
            }

            sql += ` ORDER BY metric_timestamp DESC`;
            params.push(parseInt(limit, 10));
            sql += ` LIMIT $${params.length}`;
            params.push(parseInt(offset, 10) || 0);
            sql += ` OFFSET $${params.length}`;

            const { rows } = await db.query(sql, params);

            const rowsForCoach = (rows || []).filter(r => extractCoachNo(r.asset_name) === techCoachNo);
            const totalCount = rowsForCoach.length;
            const todayStart = new Date();
            todayStart.setHours(0, 0, 0, 0);
            const todayCount = rowsForCoach.filter(r => new Date(r.metric_timestamp || r.created_at) >= todayStart).length;

            return rowsForCoach.map((row, i) => ({
                log_id: row.id,
                event_time: toIST(row.metric_timestamp || row.created_at),
                acp_status: row.count_value ?? 0,
                device_id: row.device_id || 'N/A',
                train_location: row.loc_name,
                raw_asset_name: row.asset_name,
                history_sequence_no: totalCount - i,
                total_lifetime_pulls: totalCount,
                today_pulls_count: todayCount
            }));
        } catch (error) {
            console.error("Error in getCoachAcpHistory:", error.message);
            throw error;
        }
    },

    getFilteredLogs: async (trainNo, techCoachNo) => {
        try {
            const params = ['METRICS'];
            let sql = `SELECT id, loc_name, asset_name, msg_type, metric_timestamp, count_value, totalized_count, device_id, created_at
                       FROM "${TABLE}"
                       WHERE loc_name IS NOT NULL AND asset_name IS NOT NULL AND msg_type = $1`;

            if (trainNo) {
                params.push(trainNo);
                sql += ` AND loc_name = $${params.length}`;
            }

            sql += ` ORDER BY created_at DESC LIMIT 10000`;

            const { rows: data } = await db.query(sql, params);
            if (!data || data.length === 0) return [];

            const rows = techCoachNo
                ? data.filter(r => extractCoachNo(r.asset_name) === techCoachNo)
                : data;

            const grouped = {};
            for (const row of rows) {
                const coachNo = extractCoachNo(row.asset_name);
                if (!coachNo) continue;
                const key = `${row.loc_name}|${coachNo}`;
                if (!grouped[key]) {
                    grouped[key] = { latest: row, todayCount: 0, totalCount: 0, loc_name: row.loc_name, coach_no: coachNo };
                }
                grouped[key].totalCount++;
                const ts = new Date(row.created_at);
                const todayStart = new Date();
                todayStart.setHours(0, 0, 0, 0);
                if (ts >= todayStart) grouped[key].todayCount++;
            }

            return Object.values(grouped).map((g) => ({
                train_no: g.loc_name || trainNo || 'Unknown',
                comm_coach_no: g.coach_no,
                tech_coach_no: g.coach_no,
                device_id: g.latest.device_id || 'N/A',
                last_heartbeat: toIST(g.latest.metric_timestamp || g.latest.created_at),
                last_trigger: null,
                today_count: g.todayCount,
                total_count: g.totalCount,
                acp_status: String(g.latest.count_value ?? 0),
                totalized_count: g.latest.totalized_count ?? 0,
                train_location: g.loc_name || null,
                status: g.todayCount > 0 ? 'Active' : 'Inactive',
                fsds_status: null,
                fsds_bypass: null,
                fsds_timestamp: null
            }));
        } catch (error) {
            throw new Error("Error fetching filtered logs: " + error.message);
        }
    }
};

module.exports = AcpModel;

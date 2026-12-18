const db = require("../config/rdsDb");

class CoachConfigModel {
    async getDetailsByCoach(coachNo) {
        const { rows: coachRows } = await db.query('SELECT * FROM "coach_master" WHERE "coach_unique_id" = $1', [coachNo]);

        if (!coachRows || coachRows.length === 0) {
            const { rows: fallbackRows } = await db.query('SELECT * FROM "coach_configurations" WHERE "coach_no" = $1', [coachNo]);
            return fallbackRows[0] || null;
        }

        const coachInfo = coachRows[0];
        const coachId = coachInfo.coach_id;

        let trainNumber = null;
        if (coachInfo.train_id) {
            const { rows: trainRows } = await db.query('SELECT "train_number" FROM "train_master" WHERE "train_id" = $1', [coachInfo.train_id]);
            trainNumber = trainRows[0]?.train_number || null;
        }

        const { rows: rawModules } = await db.query('SELECT "module_id", "module_unique_id" FROM "master_module" WHERE "coach_id" = $1', [coachId]);

        const modules = [];
        for (const mod of rawModules || []) {
            const { rows: mappings } = await db.query(`
                SELECT mdm.id, dm.device_id, dm.short_name, dm.full_name, dm.device_unique_id, dm.is_active
                FROM "module_device_mapping" mdm
                LEFT JOIN "device_master" dm ON dm.device_id = mdm.device_id
                WHERE mdm.module_id = $1
            `, [mod.module_id]);
            modules.push({ ...mod, module_device_mapping: mappings });
        }

        const rows = [];
        for (const mod of modules || []) {
            for (const mapping of mod.module_device_mapping || []) {
                rows.push({
                    coach_id: coachInfo.coach_id,
                    coach_unique_id: coachInfo.coach_unique_id,
                    coach_display_id: coachInfo.coach_display_id,
                    train_number: trainNumber,
                    device_id: mapping?.device_id || null,
                    short_name: mapping?.short_name || null,
                    full_name: mapping?.full_name || null,
                    device_unique_id: mapping?.device_unique_id || null,
                    is_active: mapping?.is_active || null,
                    module_id: mod.module_id,
                    module_unique_id: mod.module_unique_id,
                    module_device_mapping_id: mapping?.id || null
                });
            }
        }

        const fittedDevices = [];
        const deviceSet = new Set();

        for (const row of rows) {
            if (row.device_id && !deviceSet.has(row.device_id)) {
                deviceSet.add(row.device_id);
                const deviceName = row.short_name || row.full_name || row.device_unique_id || `Device ${row.device_id}`;
                fittedDevices.push(deviceName);
            }
        }

        return {
            coach_no: coachInfo.coach_unique_id,
            coach_type: coachInfo.coach_display_id || '',
            rake_no: trainNumber || '',
            wsp_make: 'N/A',
            fitted_devices: fittedDevices,
            devices: rows.filter(r => r.device_id).map(r => ({
                device_id: r.device_id,
                short_name: r.short_name,
                full_name: r.full_name,
                device_unique_id: r.device_unique_id,
                is_active: r.is_active,
                module_id: r.module_id,
                module_unique_id: r.module_unique_id
            }))
        };
    }
}

module.exports = new CoachConfigModel();

const Pneumatic = require('../models/pneumatic.model');
const db = require('../config/rdsDb');
const { generatePneumaticHistoryPdf, generatePneumaticFaultsPdf, mapDeviceId } = require('../utils/pneumaticPdfGenerator');
const rbac = require('../utils/rbac');

// Project 2's coaches_railway now lives in RDS as "p2_coaches_railway" (RDS already
// had a Project 1 table named "coaches_railway"). Fall back to Project 1's table,
// then to the hardcoded device map, matching the pre-migration 3-tier cascade.
async function fetchCoachRows(columns) {
    const colList = columns.map(c => `"${c}"`).join(', ');
    try {
        const { rows } = await db.query(`SELECT ${colList} FROM "p2_coaches_railway"`);
        if (rows && rows.length > 0) return rows;
    } catch (e) { /* ignore */ }
    try {
        const { rows } = await db.query(`SELECT ${colList} FROM "coaches_railway"`);
        return rows || [];
    } catch (e) {
        return [];
    }
}

exports.receiveData = async (req, res) => {
    try {
        const payload = req.body;
        if (req.query.confirmationToken) return res.status(200).send("OK");
        if (!payload) return res.status(400).json({ success: false, message: "Empty payload" });

        const formattedTime = (payload.timestamp || new Date().toISOString())
            .replace('T', ' ').replace(/\..*Z|Z/, '');

        const bpcRow = {
            device_id: payload.device_id || null,
            coach_no: payload.coach_no || payload.coach_number || null,
            bp: payload.bp != null ? parseFloat(payload.bp) : 0,
            fp: payload.fp != null ? parseFloat(payload.fp) : 0,
            bc: payload.bc != null ? parseFloat(payload.bc) : 0,
            cr: payload.cr != null ? parseFloat(payload.cr) : 0,
            brake_status: payload.brake_status || 'Normal',
            brake_duration: payload.brake_duration || 0,
            brake_applied_time: payload.brake_applied_time || 0,
            brake_released_time: payload.brake_released_time || 0,
            brake_fault: payload.brake_fault || null,
            timestamp: formattedTime
        };

        const pressureLogsRow = {
            device_id: payload.device_id || null,
            coach_number: payload.coach_no || payload.coach_number || null,
            bp_pressure: payload.bp != null ? parseFloat(payload.bp) : 0,
            current_pressure: payload.bc != null ? parseFloat(payload.bc) : 0,
            brake_applied_time: payload.brake_applied_time || null,
            brake_released_time: payload.brake_released_time || null,
            timestamp: formattedTime,
            train_no: payload.train_no || payload.train_number || null,
            coach_type: payload.coach_type || null,
            owning_rly: payload.owning_rly || null
        };

        let insertedId = null;
        try {
            const insOld = await db.insert('bpc_pressure', bpcRow);
            if (insOld?.data?.[0]?.id) insertedId = insOld.data[0].id;
        } catch (errOld) {
            console.error("[bpc_pressure insert error]:", errOld.message);
        }

        try {
            const insNew = await db.insert('pressure_logs', pressureLogsRow);
            if (!insertedId && insNew?.data?.[0]?.id) insertedId = insNew.data[0].id;
        } catch (errNew) {
            console.error("[pressure_logs insert error]:", errNew.message);
        }

        if (global._io) {
            global._io.emit('pneumatic:update', {
                ...bpcRow,
                id: insertedId
            });
        }

        return res.status(201).json({ success: true, message: "Pneumatic data stored", id: insertedId });
    } catch (error) {
        console.error("Pneumatic Receive Error:", error.message);
        res.status(500).json({ success: false, error: error.message });
    }
};

exports.getBreakBindingData = async (req, res) => {
    if (!rbac.isModuleAuthorized(req.user, 'brake_binding')) {
        return res.status(404).json({
            success: false,
            message: "No brake binding data found or access restricted for your location"
        });
    }
    try {
        let filterDeviceId = req.query.deviceId || null;
        const fromDate = req.query.from_date || null;
        const toDate = req.query.to_date || null;

        const requestedLimit = Math.max(parseInt(req.query.limit, 10) || 10, 1);
        // The app requests 10,000 rows for date-range exports. Some coaches
        // produce more than 10,000 readings in a day, so allow a larger
        // bounded result only for those bulk date-range requests.
        const isBulkDateExport = Boolean(fromDate && toDate && requestedLimit >= 10000);
        const historyLimit = isBulkDateExport
            ? 50000
            : Math.min(parseInt(req.query.limit, 10) || 10000, 10000);
        const limit = isBulkDateExport ? 50000 : Math.min(requestedLimit, 10000);
        const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);

        const readings = await Pneumatic.getLatestReading(filterDeviceId, req.user, limit, offset, fromDate, toDate);

        if (!readings || readings.length === 0) {
            if (!filterDeviceId && req.user && !rbac.isUnrestrictedUser(req.user)) {
                const userLoc = rbac.getUserLocation(req.user);
                if (userLoc) {
                    const devs = await fetchCoachRows(['device_id', 'Location']);
                    const match = (devs || []).find(d => String(d.Location || '').toLowerCase() === String(userLoc).toLowerCase());
                    if (match) filterDeviceId = match.device_id;
                }
            }
            if (filterDeviceId) {
                const activeDeviceId = filterDeviceId;

                let evtData = { data: [] };
                let fltData = { data: [] };
                try {
                    const { rows } = await db.query(
                        `SELECT id, timestamp, event_status, coach_no, event_message FROM "event_publish" WHERE device_id = $1 ORDER BY timestamp DESC LIMIT $2`,
                        [activeDeviceId, historyLimit]
                    );
                    evtData = { data: rows };
                } catch (e) { /* ignore */ }
                try {
                    const { rows } = await db.query(
                        `SELECT device_id, fault_name, timestamp, event_message FROM "brake_fault_event" WHERE device_id = $1 ORDER BY timestamp DESC LIMIT $2`,
                        [activeDeviceId, historyLimit]
                    );
                    fltData = { data: rows };
                } catch (e) { /* ignore */ }

                return res.status(200).json({
                    success: true,
                    state: 'No Sensor Data',
                    readings: { bp: 0, fp: 0, bc: 0, cr: 0, dropRate: 0, brakeDuration: 0, appliedTime: 0, releasedTime: 0 },
                    recentEvents: (evtData.data || []).map(e => ({ id: e.id, time: e.timestamp, status: e.event_status, coach: e.coach_no, reason: e.event_message })),
                    activeFaults: (fltData.data || []).map(f => ({ deviceId: f.device_id, type: f.fault_name, severity: 'High', description: f.event_message, timestamp: f.timestamp })),
                    lastUpdated: new Date().toISOString()
                });
            }
            return res.status(404).json({
                success: false,
                message: filterDeviceId ? `No data found for device: ${filterDeviceId}` : "No data found or access restricted"
            });
        }

        const getStableValue = (sensorKey) => {
            if (readings.length < 2) return readings[0][sensorKey];
            const frequencyMap = {};
            let maxFreq = 0;
            let mostFrequentValue = readings[0][sensorKey];
            const analysisSet = readings.slice(0, 7);

            analysisSet.forEach((r) => {
                const val = parseFloat(r[sensorKey]).toFixed(1);
                frequencyMap[val] = (frequencyMap[val] || 0) + 1;
                if (frequencyMap[val] > maxFreq) {
                    maxFreq = frequencyMap[val];
                    mostFrequentValue = val;
                }
            });

            const latestVal = parseFloat(readings[0][sensorKey]).toFixed(1);
            if (latestVal !== mostFrequentValue && maxFreq >= 2) {
                return mostFrequentValue;
            }
            return readings[0][sensorKey];
        };

        const data = {
            ...readings[0],
            bp: getStableValue('bp'),
            fp: getStableValue('fp'),
            bc: getStableValue('bc'),
            cr: getStableValue('cr')
        };

        const lastData = readings[1] || readings[0];
        const checkSpike = (newVal, lastVal) => {
            return Math.abs(parseFloat(newVal) - parseFloat(lastVal)) > 7000 ? lastVal : newVal;
        };

        const finalData = {
            ...data,
            bp: checkSpike(data.bp, lastData.bp),
            fp: checkSpike(data.fp, lastData.fp),
            bc: checkSpike(data.bc, lastData.bc),
            cr: checkSpike(data.cr, lastData.cr)
        };

        const prevData = lastData;
        const activeDeviceId = filterDeviceId || finalData.device_id;

        let dbCoach = null;
        try {
            const { rows: fbRows } = await db.query(
                `SELECT technical_id, coach_no, "Train_no", "Location" FROM "p2_coaches_railway" WHERE device_id = $1 LIMIT 1`,
                [activeDeviceId]
            );
            if (fbRows && fbRows.length > 0) dbCoach = fbRows[0];
        } catch (e) { /* ignore */ }

        if (!dbCoach) {
            try {
                const { rows: fbRows } = await db.query(
                    `SELECT technical_id, coach_no, "Train_no", "Location" FROM "coaches_railway" WHERE device_id = $1 LIMIT 1`,
                    [activeDeviceId]
                );
                if (fbRows && fbRows.length > 0) dbCoach = fbRows[0];
            } catch (e) { /* ignore */ }
        }

        const deviceMapping = {
            'SCBB NP001': { technical_id: 'NP001', coach_no: 'NP1', Train_no: 'NAGPUR01', Location: 'Nagpur' },
            'SCBB NP002': { technical_id: 'NP002', coach_no: 'NP2', Train_no: 'NAGPUR01', Location: 'Nagpur' },
            'SCBB NP003': { technical_id: 'NP003', coach_no: 'NP3', Train_no: 'NAGPUR01', Location: 'Nagpur' },
            'Raspberry4_5': { technical_id: '19771', coach_no: 'B2', Train_no: '12345', Location: 'Nagpur' },
            'Raspberry4_6': { technical_id: '226965', coach_no: 'C3', Train_no: '12069', Location: 'Nagpur' },
            'Raspberry4_4': { technical_id: '231035', coach_no: 'M3', Train_no: '13071', Location: 'Kolkata' },
            'Raspberry4_1': { technical_id: '231545', coach_no: 'S4', Train_no: '13277', Location: 'Jaipur' },
            'Raspberry4_2': { technical_id: '193431', coach_no: 'S3', Train_no: '12578', Location: 'Howrah' },
            'Raspberry4_3': { technical_id: '197832', coach_no: 'D3', Train_no: '65214', Location: 'Howrah' }
        };

        if (filterDeviceId && !dbCoach) {
            dbCoach = deviceMapping[activeDeviceId] || null;
        }

        const eventParams = [activeDeviceId];
        const eventConds = ['device_id = $1'];
        const faultParams = [activeDeviceId];
        const faultConds = ['device_id = $1'];

        if (fromDate) {
            const start = `${fromDate}T00:00:00`;
            eventParams.push(start); eventConds.push(`timestamp >= $${eventParams.length}`);
            faultParams.push(start); faultConds.push(`timestamp >= $${faultParams.length}`);
        }
        if (toDate) {
            const end = `${toDate}T23:59:59`;
            eventParams.push(end); eventConds.push(`timestamp <= $${eventParams.length}`);
            faultParams.push(end); faultConds.push(`timestamp <= $${faultParams.length}`);
        }
        eventParams.push(historyLimit);
        faultParams.push(historyLimit);

        let eventRows = [];
        let faultRows = [];
        try {
            const r = await db.query(
                `SELECT id, timestamp, event_status, coach_no, bp, bc, event_message FROM "event_publish" WHERE ${eventConds.join(' AND ')} ORDER BY timestamp DESC LIMIT $${eventParams.length}`,
                eventParams
            );
            eventRows = r.rows;
        } catch (e) { /* ignore */ }
        try {
            const r = await db.query(
                `SELECT device_id, fault_name, timestamp, event_message FROM "brake_fault_event" WHERE ${faultConds.join(' AND ')} ORDER BY timestamp DESC LIMIT $${faultParams.length}`,
                faultParams
            );
            faultRows = r.rows;
        } catch (e) { /* ignore */ }

        const eventData = { data: eventRows };
        const faultData = { data: faultRows };

        const fallback = deviceMapping[activeDeviceId] || {};

        const finalCoachInfo = {
            technical_id: dbCoach?.technical_id || fallback.technical_id || "N/A",
            coach_no: dbCoach?.coach_no || fallback.coach_no || finalData.coach_no || "Unknown",
            Train_no: dbCoach?.Train_no || fallback.Train_no || "Unknown",
            Location: dbCoach?.Location || fallback.Location || "Unknown"
        };

        const bp = parseFloat(finalData.bp) || 0;
        const fp = parseFloat(finalData.fp) || 0;
        const bc = parseFloat(finalData.bc) || 0;
        const cr = parseFloat(finalData.cr) || 0;
        const prevBP = parseFloat(prevData.bp) || 0;

        const lastSeen = new Date(finalData.timestamp);
        const now = new Date();
        const timeDiff = Math.max((lastSeen - new Date(prevData.timestamp)) / 1000, 1);
        const bpDropRate = (prevBP - bp) / timeDiff;

        let detectedState = finalData.brake_status || 'Normal';
        if ((now - lastSeen) > 300000) detectedState = 'Sensor Offline';

        let newAlerts = {
            binding_residual: (bc > 0.1 && bp >= 4.8) ? 'red' : 'green',
            binding_severe: (bc >= 3.1) ? 'warning' : 'green',
            leakage: (bc <= 0.1 && (bp <= 4.8 || fp <= 5.8)) ? 'warning' : 'green',
            cr_overcharge: (cr >= 5.2) ? 'red' : 'green',
            dv_defect: (bpDropRate >= 0.6 && bc <= 1.2) ? 'warning' : 'green',
            emergency: (bpDropRate >= 0.6) ? 'yellow' : 'green'
        };

        if (detectedState === 'Normal' || detectedState === 'IDLE') {
            if (newAlerts.binding_residual === 'red' || newAlerts.binding_severe === 'warning') {
                detectedState = 'Brake Binding';
            } else if (newAlerts.emergency === 'yellow') {
                detectedState = 'Emergency Brake';
            } else if (newAlerts.leakage === 'warning') {
                detectedState = 'Air Leakage';
            } else if (newAlerts.dv_defect === 'warning') {
                detectedState = 'DV Defect';
            } else if (newAlerts.cr_overcharge === 'red') {
                detectedState = 'Overcharge';
            }
        }

        // Notifications/SMS for brake faults and CR overcharge are dispatched exclusively by
        // brakeFaultWatcher.js's 24/7 background poller, so they fire regardless of whether
        // this endpoint is ever called, and aren't duplicated by a second dispatch here.

        res.status(200).json({
            success: true,
            context: {
                deviceId: activeDeviceId,
                technical_id: finalCoachInfo.technical_id,
                coach_no: finalCoachInfo.coach_no,
                Train_no: finalCoachInfo.Train_no,
                location: finalCoachInfo.Location || finalCoachInfo.location || "Unknown"
            },
            state: detectedState,
            brakeStatus: finalData.brake_status || "IDLE",
            alerts: newAlerts,
            readings: {
                bp, fp, bc, cr,
                dropRate: Math.abs(bpDropRate).toFixed(2),
                brakeDuration: finalData.brake_duration || 0,
                appliedTime: finalData.brake_applied_time || 0,
                releasedTime: finalData.brake_released_time || 0
            },
            recentEvents: (eventData.data || []).map(evt => ({
                id: evt.id,
                time: evt.timestamp,
                status: evt.event_status || "LOG",
                coach: evt.coach_no || finalCoachInfo.coach_no,
                bp: evt.bp, bc: evt.bc,
                reason: evt.event_message || "System Log"
            })),
            activeFaults: (faultData.data || []).map(f => ({
                deviceId: f.device_id,
                type: f.fault_name || "System Fault",
                severity: "High",
                description: f.event_message || f.fault_name,
                timestamp: f.timestamp
            })),
            history: {
                limit: historyLimit,
                data: readings.slice(0, historyLimit).map(row => ({
                    timestamp: row.timestamp,
                    device_id: row.device_id,
                    location: row.Location || row.location || finalCoachInfo.location,
                    train_no: row.Train_no || row.train_no || finalCoachInfo.Train_no,
                    coach_no: row.coach_no,
                    bp: row.bp,
                    fp: row.fp,
                    bc: row.bc,
                    cr: row.cr,
                    brake_status: row.brake_status,
                    brake_applied_time: row.brake_applied_time || 0,
                    brake_released_time: row.brake_released_time || 0,
                    brake_duration: row.brake_duration || 0
                }))
            },
            lastUpdated: finalData.timestamp
        });

    } catch (err) {
        console.error("Controller Error:", err);
        res.status(500).json({ success: false, error: err.message });
    }
};

exports.getCoachesByLocation = async (req, res) => {
    if (!rbac.isModuleAuthorized(req.user, 'brake_binding')) {
        return res.status(200).json({
            success: true,
            message: "No coaches accessible for your location",
            count: 0,
            data: []
        });
    }
    try {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Unauthorized: User details not found in token"
            });
        }

        // Only the tester sees every division (see utils/rbac.js).
        const unrestricted = rbac.isUnrestrictedUser(req.user);

        const userLocation = !unrestricted ? rbac.getUserLocation(req.user) : null;
        if (!unrestricted && !userLocation) {
            return res.status(403).json({
                success: false,
                message: "Access denied: No region or division mapped to this user account"
            });
        }

        // Case-insensitive location match that also accepts suffixed locations (e.g. Jaipur_N1)
        // and Eastern Railway clusters (Kolkata / Howrah).
        const matchesLocation = (location) => {
            if (!location || !userLocation) return false;
            const rowLoc = String(location).trim().toLowerCase();
            const userLoc = String(userLocation).trim().toLowerCase();
            if (
                (rowLoc.includes('kolkata') || rowLoc.includes('kolkatta') || rowLoc.includes('howrah')) &&
                (userLoc.includes('kolkata') || userLoc.includes('kolkatta') || userLoc.includes('howrah'))
            ) {
                return true;
            }
            return (
                rowLoc === userLoc ||
                rowLoc.startsWith(`${userLoc}_`) ||
                rowLoc.startsWith(`${userLoc} `) ||
                userLoc.startsWith(`${rowLoc}_`) ||
                userLoc.startsWith(`${rowLoc} `)
            );
        };

        const COACH_COLUMNS = ['id', 'technical_id', 'coach_no', 'device_id', 'Train_no', 'Location', 'Actual_id'];

        // Try Project 2 data (now in RDS as p2_coaches_railway) first
        let coaches = [];
        let coachesP2 = [];
        try {
            const { rows } = await db.query(`SELECT ${COACH_COLUMNS.map(c => `"${c}"`).join(', ')} FROM "p2_coaches_railway"`);
            coachesP2 = rows || [];
        } catch (e) { /* ignore */ }

        const coachesOldFiltered = coachesP2.filter(
            (c) => unrestricted || matchesLocation(c.Location)
        );
        if (coachesOldFiltered.length > 0) {
            coaches = coachesOldFiltered;
        } else {
            // Fallback: Project 1's coaches_railway
            const coachesAdmin = await db.select('coaches_railway', { columns: COACH_COLUMNS });
            const coachesAdminFiltered = (coachesAdmin.data || []).filter(
                (c) => unrestricted || matchesLocation(c.Location)
            );
            if (coachesAdminFiltered.length > 0) {
                coaches = coachesAdminFiltered;
            }
        }

        if (!coaches || coaches.length === 0) {
            // Last resort: hardcoded device mapping
            const deviceMapping = {
                'Raspberry4_3': { technical_id: '197832', coach_no: 'D3', Train_no: '13009', Location: 'Howrah' },
                'Raspberry4_2': { technical_id: '193431', coach_no: 'S3', Train_no: '12273', Location: 'Howrah' },
                'Raspberry5_5': { technical_id: '231035', coach_no: 'S5', Train_no: '12273', Location: 'Howrah' },
                'Raspberry4_5': { technical_id: '19771', coach_no: 'B2', Train_no: '12345', Location: 'Jaipur_N1' },
                'Raspberry4_6': { technical_id: '232620', coach_no: 'S3', Train_no: '19711', Location: 'Jaipur_N2' },
                'Raspberry4_7': { technical_id: '226965', coach_no: 'LWSCZ-AC', Train_no: '1207069', Location: 'Nagpur' },
                'Raspberry4_8': { technical_id: '135784', coach_no: 'B2', Train_no: '240697', Location: 'Mumbai' },
                'SCBB NP001': { technical_id: 'NP001', coach_no: 'NP1', Train_no: 'NAGPUR01', Location: 'Nagpur' },
                'SCBB NP002': { technical_id: 'NP002', coach_no: 'NP2', Train_no: 'NAGPUR01', Location: 'Nagpur' },
                'SCBB NP003': { technical_id: 'NP003', coach_no: 'NP3', Train_no: 'NAGPUR01', Location: 'Nagpur' },
            };
            if (!unrestricted) {
                const filtered = Object.entries(deviceMapping).filter(([_, info]) =>
                    matchesLocation(info.Location)
                );
                coaches = filtered.map(([deviceId, info], idx) => ({
                    id: idx + 1,
                    technical_id: info.technical_id,
                    coach_no: info.coach_no,
                    device_id: deviceId,
                    Train_no: info.Train_no,
                    Location: info.Location,
                    Actual_id: info.technical_id
                }));
            } else {
                coaches = Object.entries(deviceMapping).map(([deviceId, info], idx) => ({
                    id: idx + 1,
                    technical_id: info.technical_id,
                    coach_no: info.coach_no,
                    device_id: deviceId,
                    Train_no: info.Train_no,
                    Location: info.Location,
                    Actual_id: info.technical_id
                }));
            }
        }

        if (!coaches || coaches.length === 0) {
            return res.status(200).json({
                success: true,
                message: "No coaches registered or accessible for your location",
                count: 0,
                data: []
            });
        }

        const userLoc = rbac.getUserLocation(req.user);
        return res.status(200).json({
            success: true,
            message: unrestricted ? "All coaches fetched (Admin View)" : `Coaches fetched for location: ${userLoc}`,
            count: coaches.length,
            data: coaches
        });

    } catch (err) {
        console.error("Error in getCoachesByLocation:", err.message);
        return res.status(500).json({
            success: false,
            error: err.message
        });
    }
};

exports.exportHistoryPdf = async (req, res) => {
    if (!rbac.isModuleAuthorized(req.user, 'brake_binding')) {
        return res.status(403).json({ success: false, message: 'Access restricted' });
    }
    try {
        const fromDate = req.query.from_date || null;
        const toDate   = req.query.to_date   || null;
        const deviceId = req.query.deviceId  || null;
        const reqLimit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50000, 1), 50000);
        const rows = await Pneumatic.getLatestReading(deviceId, req.user, reqLimit, 0, fromDate, toDate);
        if (!rows || rows.length === 0) {
            return res.status(404).json({ success: false, message: 'No data found for selected range' });
        }

        // Look up coach metadata (train, location, coach_no) from coaches_railway,
        // falling back to the known device registry when a device isn't in that table.
        const FALLBACK_DEVICE_INFO = {
            'Raspberry4_3': { coach_no: 'D3', Train_no: '13009', Location: 'Howrah' },
            'Raspberry4_2': { coach_no: 'S3', Train_no: '12273', Location: 'Howrah' },
            'Raspberry5_5': { coach_no: 'S5', Train_no: '12273', Location: 'Howrah' },
            'Raspberry4_5': { coach_no: 'B2', Train_no: '12345', Location: 'Jaipur_N1' },
            'Raspberry4_6': { coach_no: 'S3', Train_no: '19711', Location: 'Jaipur_N2' },
            'Raspberry4_7': { coach_no: 'LWSCZ-AC', Train_no: '1207069', Location: 'Nagpur' },
            'Raspberry4_8': { coach_no: 'B2', Train_no: '240697', Location: 'Mumbai' },
        };

        let coachLookup = {};
        try {
            const coachRows = await fetchCoachRows(['device_id', 'Train_no', 'Location', 'coach_no']);
            if (coachRows) {
                for (const c of coachRows) {
                    if (c.device_id) coachLookup[c.device_id] = c;
                }
            }
        } catch (_) { /* non-critical */ }

        const resolveCoach = (rawDeviceId) =>
            coachLookup[rawDeviceId] || FALLBACK_DEVICE_INFO[rawDeviceId] || {};

        // Enrich rows with mapped device ID, train, location from coach registry
        for (const row of rows) {
            const coach = resolveCoach(row.device_id);
            row.device_id = mapDeviceId(row.device_id);
            if (!row.train_no && !row.Train_no) row.train_no = coach.Train_no || '';
            if (!row.location && !row.Location) row.location = coach.Location || '';
        }

        const firstCoach = deviceId ? resolveCoach(deviceId) : {};
        const trainNo = firstCoach.Train_no || rows[0]?.train_no || rows[0]?.Train_no || 'N/A';
        const location = firstCoach.Location || rows[0]?.location || rows[0]?.Location || 'N/A';

        const fmtDate = (d) => {
            if (!d) return '';
            try {
                const dt = new Date(d);
                const p = (n) => String(n).padStart(2, '0');
                return `${p(dt.getDate())}/${p(dt.getMonth() + 1)}/${dt.getFullYear()}`;
            } catch (_) { return String(d); }
        };
        const now = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const ts = `${now.getFullYear()}${p(now.getMonth()+1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
        generatePneumaticHistoryPdf(res, {
            rows,
            meta: {
                title:     'Brake Binding Monitoring Report',
                period:    fromDate && toDate ? `Period: ${fmtDate(fromDate)} to ${fmtDate(toDate)}` : `Period: Latest ${rows.length} records`,
                metadata:  `Train: ${trainNo}  |  Location: ${location}  |  Device: ${deviceId ? mapDeviceId(deviceId) : 'All Devices'}`,
                generated: `Generated: ${p(now.getDate())}/${p(now.getMonth()+1)}/${now.getFullYear()} ${p(now.getHours())}:${p(now.getMinutes())}  |  Total Records: ${rows.length}`,
                filename:  `brake_binding_history_${ts}.pdf`,
            },
        });
    } catch (err) {
        console.error('exportHistoryPdf error:', err.message);
        if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
    }
};

exports.exportFaultsPdf = async (req, res) => {
    if (!rbac.isModuleAuthorized(req.user, 'brake_binding')) {
        return res.status(403).json({ success: false, message: 'Access restricted' });
    }
    try {
        const fromDate = req.query.from_date || null;
        const toDate   = req.query.to_date   || null;
        const deviceId = req.query.deviceId  || null;
        const reqLimit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50000, 1), 50000);

        const params = [];
        const conds = [];
        if (deviceId) { params.push(deviceId); conds.push(`device_id = $${params.length}`); }
        if (fromDate) { params.push(`${fromDate}T00:00:00`); conds.push(`timestamp >= $${params.length}`); }
        if (toDate) { params.push(`${toDate}T23:59:59`); conds.push(`timestamp <= $${params.length}`); }

        if (req.user && !rbac.isUnrestrictedUser(req.user)) {
            const userLoc = rbac.getUserLocation(req.user);
            if (!userLoc) return res.status(403).json({ success: false, message: 'No location mapped' });
            const devRows = await fetchCoachRows(['device_id', 'Location']);
            const allowedIds = (devRows || [])
                .filter(d => String(d.Location || '').toLowerCase().includes(String(userLoc).toLowerCase()) || String(userLoc).toLowerCase().includes(String(d.Location || '').toLowerCase()))
                .map((d) => d.device_id)
                .filter(Boolean);
            if (allowedIds.length === 0) return res.status(404).json({ success: false, message: 'No data for your location' });
            const ph = allowedIds.map(d => { params.push(d); return `$${params.length}`; });
            conds.push(`device_id IN (${ph.join(', ')})`);
        }

        let sql = `SELECT device_id, fault_name, timestamp, event_message FROM "brake_fault_event"`;
        if (conds.length) sql += ` WHERE ${conds.join(' AND ')}`;
        params.push(reqLimit);
        sql += ` ORDER BY timestamp DESC LIMIT $${params.length}`;

        const { rows: faults } = await db.query(sql, params);
        if (!faults || faults.length === 0) return res.status(404).json({ success: false, message: 'No fault data found' });
        for (const f of faults) {
            if (f.device_id) f.device_id = mapDeviceId(f.device_id);
        }
        const now = new Date();
        const p = (n) => String(n).padStart(2, '0');
        const ts = `${now.getFullYear()}${p(now.getMonth()+1)}${p(now.getDate())}_${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
        generatePneumaticFaultsPdf(res, {
            faults,
            meta: {
                title:     'Active Faults Report',
                period:    fromDate && toDate ? `Period: ${fromDate} to ${toDate}` : 'Latest faults',
                metadata:  `Device: ${deviceId ? mapDeviceId(deviceId) : 'All'}`,
                generated: `Generated: ${p(now.getDate())}/${p(now.getMonth()+1)}/${now.getFullYear()} ${p(now.getHours())}:${p(now.getMinutes())}  |  Total Faults: ${faults.length}`,
                filename:  `active_faults_${ts}.pdf`,
            },
        });
    } catch (err) {
        console.error('exportFaultsPdf error:', err.message);
        if (!res.headersSent) res.status(500).json({ success: false, error: err.message });
    }
};

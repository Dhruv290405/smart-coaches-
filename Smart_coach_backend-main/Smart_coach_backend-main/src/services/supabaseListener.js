// src/services/supabaseListener.js
// Polls RDS for new ACP IoT rows inserted by AWS Lambda and emits them live via Socket.IO.
// (Previously used Supabase Realtime; a direct Postgres connection has no equivalent
// push mechanism, so this polls for rows newer than the last-seen id instead — same
// pattern as src/services/hamsAlertWatcher.js.)
const db = require('../config/rdsDb');

const TABLE = process.env.ACP_SUPABASE_TABLE || 'railway_acp_data';
const POLL_INTERVAL_MS = 5 * 1000;
const BATCH_LIMIT = 500;

let _lastId = null;

const extractCoachNo = (assetName) => {
    if (!assetName) return null;
    const parts = assetName.split(' ');
    if (parts.length >= 4 && parts[2] === 'ACP') return parts[1];
    return assetName;
};

function emitRow(row) {
    const coachNo = extractCoachNo(row.asset_name);
    console.log(`🔥 New ACP event from IoT — Coach: ${coachNo}, Count: ${row.count_value}, Train: ${row.loc_name}`);

    try {
        const result = {
            timestamp: row.metric_timestamp || new Date().toISOString(),
            coachNo: row.asset_name || coachNo,
            tech_coach_no: coachNo,
            acp_status: row.count_value,
            total_count: row.totalized_count,
            train_location: row.loc_name,
            raw_asset_name: row.asset_name,
            source: 'rds_poll'
        };

        // Emit ACP update via Socket.IO to all connected frontend clients
        if (global._io) {
            global._io.emit('acp:update', result);
            console.log(`✅ Emitted acp:update to Socket.IO for coach ${coachNo}`);
        }
    } catch (err) {
        console.error("Error processing ACP RDS poll event:", err);
    }
}

async function seed() {
    // Record the latest id silently so a restart/deploy does not re-emit the
    // entire table's history as "new" events.
    const { rows } = await db.query(
        `SELECT "id" FROM "${TABLE}" ORDER BY "id" DESC LIMIT 1`
    );
    _lastId = rows && rows.length > 0 ? rows[0].id : 0;
}

function startSupabaseListener() {
    console.log(`📡 Polling RDS table '${TABLE}' for AWS IoT ACP data...`);

    let running = false;

    (async () => {
        try {
            await seed();
            console.log(`✅ ACP RDS poll listener synced at '${TABLE}' id ${_lastId}.`);
        } catch (err) {
            console.error("❌ ACP RDS poll listener seed failed:", err.message);
        }

        setInterval(async () => {
            if (running) return;
            running = true;
            try {
                if (_lastId == null) { await seed(); return; }
                const { rows } = await db.query(
                    `SELECT * FROM "${TABLE}" WHERE "id" > $1 ORDER BY "id" ASC LIMIT $2`,
                    [_lastId, BATCH_LIMIT]
                );
                for (const row of (rows || [])) {
                    if (row.id > _lastId) _lastId = row.id;
                    emitRow(row);
                }
            } catch (err) {
                console.error("❌ ACP RDS poll listener error:", err.message);
            } finally {
                running = false;
            }
        }, POLL_INTERVAL_MS);
    })();
}

module.exports = { startSupabaseListener };

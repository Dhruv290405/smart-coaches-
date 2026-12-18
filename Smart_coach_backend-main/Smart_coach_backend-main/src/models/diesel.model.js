const db = require('../config/rdsDb');

const DIESEL_SENSOR_TYPE_ID = 6;

async function getDieselSensors(coachId, authorizedCoaches = null) {
  const params = [DIESEL_SENSOR_TYPE_ID];
  let sql = 'SELECT "sensor_id", "coach_id" FROM "sensor_config" WHERE "sensor_type_id" = $1';
  if (coachId) { params.push(coachId); sql += ` AND "coach_id" = $${params.length}`; }
  if (authorizedCoaches !== null && authorizedCoaches.length === 0) return [];
  const { rows: sensors } = await db.query(sql, params);

  // 'coaches' and 'trains' tables don't exist (dead code) — return basic sensor info
  return sensors.map(s => ({
    sensor_id: s.sensor_id,
    coach_id: s.coach_id,
    train_id: null,
    train_number: null,
    train_name: null
  }));
}

async function getLatestReadings(sensorIds) {
  // 'sensor_data' table doesn't exist — dead code
  return [];
}

async function getReadingHistory(sensorId, { fromDate = null, toDate = null, limit = 10000 } = {}) {
  // 'sensor_data' table doesn't exist — dead code
  return [];
}

module.exports = {
  getDieselSensors,
  getLatestReadings,
  getReadingHistory,
  DIESEL_SENSOR_TYPE_ID,
};

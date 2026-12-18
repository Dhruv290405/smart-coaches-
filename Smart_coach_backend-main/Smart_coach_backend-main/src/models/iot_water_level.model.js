const db = require('../config/rdsDb');

async function insertIoTData({ sensor_id, water_level, timestamp }) {
  const { rows } = await db.query(
    'INSERT INTO "iot_water_level" ("sensor_id", "water_level", "timestamp") VALUES ($1, $2, $3) RETURNING *',
    [sensor_id, water_level, timestamp]
  );
  console.log('Inserting IoT data:', { sensor_id, water_level, timestamp });
  return { id: rows[0].id, sensor_id, water_level, timestamp };
}

async function findRulesForSensor(sensor_id) {
  const { rows } = await db.query('SELECT "rule_id" FROM "sensor_config" WHERE "sensor_id" = $1', [sensor_id]);
  return rows;
}

async function getConditionsForRule(rule_id) {
  const { rows } = await db.query(
    'SELECT "condition_id", "rule_id", "connector", "alert_type_id" FROM "rule_condition_master" WHERE "rule_id" = $1',
    [rule_id]
  );
  return rows;
}

async function getSubConditionsForCondition(condition_id) {
  const { rows } = await db.query(
    'SELECT "sub_condition_id", "condition_id", "operator", "threshold_value", "sort_order" FROM "rule_sub_condition" WHERE "condition_id" = $1 ORDER BY "sort_order" ASC',
    [condition_id]
  );
  return rows.map(r => ({
    sub_condition_id: r.sub_condition_id,
    condition_id: r.condition_id,
    operator: (r.operator || '').toString().toUpperCase(),
    threshold_value: parseFloat(r.threshold_value),
    sort_order: r.sort_order
  }));
}

async function getWaterLevelData(sensor_id) {
  const { rows } = await db.query(
    'SELECT * FROM "iot_water_level" WHERE "sensor_id" = $1 ORDER BY "timestamp" DESC LIMIT 1',
    [sensor_id]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function getWaterLevelDataForCoach(coach_id) {
  const { rows: sensors } = await db.query(
    'SELECT "sensor_id" FROM "sensor_config" WHERE "coach_id" = $1 AND "sensor_type_id" = 5',
    [coach_id]
  );
  if (!sensors || sensors.length === 0) return null;
  const sensorIds = sensors.map(s => s.sensor_id);
  const ph = sensorIds.map((_, i) => `$${i + 1}`);
  const { rows } = await db.query(
    `SELECT * FROM "iot_water_level" WHERE "sensor_id" IN (${ph.join(', ')}) ORDER BY "timestamp" DESC`,
    sensorIds
  );
  return rows.length > 0 ? rows : null;
}

module.exports = {
  insertIoTData,
  getWaterLevelData,
  getWaterLevelDataForCoach,
  findRulesForSensor,
  getConditionsForRule,
  getSubConditionsForCondition
};

const db = require('../config/rdsDb');

exports.insertSensorData = async (sensorId, value, timestamp) => {
  const { data: inserted } = await db.insert('sensor_data', { sensor_id: sensorId, value, timestamp });
  return inserted[0].id;
};

exports.getSensorData = async ({ sensor_id, from_date, to_date, limit }) => {
  let where = [];
  let params = [];
  let idx = 1;

  if (sensor_id) { where.push(`"sensor_id" = $${idx++}`); params.push(sensor_id); }
  if (from_date) { where.push(`"timestamp" >= $${idx++}`); params.push(from_date); }
  if (to_date) { where.push(`"timestamp" <= $${idx++}`); params.push(to_date); }

  const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const lim = limit || 10000;
  params.push(lim);

  const { rows } = await db.query(
    `SELECT * FROM "sensor_data" ${whereClause} ORDER BY "timestamp" DESC LIMIT $${idx}`, params
  );
  return rows || [];
};

exports.getTrainsForUser = async (userId) => {
  const { rows } = await db.query('SELECT "train_id", "train_number", "train_name" FROM "train_master"');
  return rows || [];
};

const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class SensorModel extends BaseModel {
  constructor() {
    super('sensor_master');
  }

  async getAll(filters = {}) {
    let where = [];
    let params = [];
    let idx = 1;

    if (filters.sensor_type) {
      where.push(`"sensor_type" = $${idx++}`);
      params.push(filters.sensor_type);
    }
    if (filters.status) {
      where.push(`"status" = $${idx++}`);
      params.push(filters.status);
    }
    if (filters.search) {
      const term = `%${filters.search}%`;
      where.push(`("name" ILIKE $${idx} OR "sensor_type_name" ILIKE $${idx} OR "value_type" ILIKE $${idx})`);
      params.push(term);
      idx++;
    }

    const whereClause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const { rows: sensorRows } = await db.query(
      `SELECT * FROM "sensor_master" ${whereClause} ORDER BY "sensor_type_id" DESC`, params
    );
    if (!sensorRows || sensorRows.length === 0) return [];

    const sensorIds = sensorRows.map(s => s.sensor_type_id);
    const categoryIds = [...new Set(sensorRows.filter(s => s.category).map(s => s.category))];
    const userIds = [...new Set(sensorRows.flatMap(s => [s.created_by, s.updated_by].filter(v => v && /^\d+$/.test(String(v)))))];

    let catMap = {};
    if (categoryIds.length > 0) {
      const ph = categoryIds.map((_, i) => `$${i + 1}`);
      const { rows: cats } = await db.query(`SELECT "value_type_id", "name" FROM "value_type_master" WHERE "value_type_id" IN (${ph.join(',')})`, categoryIds);
      for (const c of cats || []) catMap[c.value_type_id] = c;
    }

    let userMap = {};
    if (userIds.length > 0) {
      const ph = userIds.map((_, i) => `$${i + 1}`);
      const { rows: users } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, userIds);
      for (const u of users || []) userMap[u.user_id] = u;
    }

    const sph = sensorIds.map((_, i) => `$${i + 1}`);

    const { rows: unitRows } = await db.query(
      `SELECT sum."sensor_id", sum."unit_id", um."unit_id" AS "u_unit_id", um."unit"
       FROM "sensor_unit_mapping" sum
       JOIN "unit_master" um ON um."unit_id" = sum."unit_id"
       WHERE sum."sensor_id" IN (${sph.join(',')})`, sensorIds
    );

    const { rows: deviceRows } = await db.query(
      `SELECT sdm."sensor_id", sdm."device_id", dm."device_id" AS "d_device_id", dm."short_name", dm."full_name"
       FROM "sensor_device_mapping" sdm
       JOIN "device_master" dm ON dm."device_id" = sdm."device_id"::text
       WHERE sdm."sensor_id" IN (${sph.join(',')})`, sensorIds
    );

    const unitMap = {};
    for (const row of unitRows || []) {
      if (!unitMap[row.sensor_id]) unitMap[row.sensor_id] = [];
      unitMap[row.sensor_id].push({ unit_id: row.u_unit_id, unit: row.unit });
    }

    const deviceMap = {};
    for (const row of deviceRows || []) {
      if (!deviceMap[row.sensor_id]) deviceMap[row.sensor_id] = [];
      deviceMap[row.sensor_id].push({ device_id: row.d_device_id, short_name: row.short_name, full_name: row.full_name });
    }

    return sensorRows.map(sensor => ({
      sensor_type_id: sensor.sensor_type_id,
      sensor_type_name: sensor.sensor_type_name,
      category: {
        id: sensor.category,
        name: sensor.category ? (catMap[sensor.category] ? catMap[sensor.category].name : null) : null
      },
      name: sensor.name,
      description: sensor.description,
      value_format: sensor.value_format,
      min_expected_value: sensor.min_expected_value,
      max_expected_value: sensor.max_expected_value,
      sampling_frequency: sensor.sampling_frequency,
      time_interval: sensor.time_interval,
      is_active: !!sensor.is_active,
      created_at: sensor.created_at,
      updated_at: sensor.updated_at,
      created_by: sensor.created_by ? (userMap[sensor.created_by] ? userMap[sensor.created_by].first_name : null) : null,
      updated_by: sensor.updated_by ? (userMap[sensor.updated_by] ? userMap[sensor.updated_by].first_name : null) : null,
      units: unitMap[sensor.sensor_type_id] || [],
      devices: deviceMap[sensor.sensor_type_id] || []
    }));
  }

  async deleteSensorById(sensorId) {
    await db.query('DELETE FROM "sensor_unit_mapping" WHERE "sensor_id" = $1', [sensorId]);
    await db.query('DELETE FROM "sensor_device_mapping" WHERE "sensor_id" = $1', [sensorId]);
    const { rows } = await db.query('DELETE FROM "sensor_master" WHERE "sensor_type_id" = $1 RETURNING *', [sensorId]);
    return rows && rows.length > 0;
  }

  async getById(sensorId) {
    const { rows } = await db.query('SELECT * FROM "sensor_master" WHERE "sensor_type_id" = $1 LIMIT 1', [sensorId]);
    return rows[0] || null;
  }

  async getAllCategories() {
    const { rows } = await db.query('SELECT "value_type_id", "name", "base_unit" FROM "value_type_master" ORDER BY "name"');
    return rows || [];
  }

  async getUnitsByCategory(categoryId) {
    const { rows } = await db.query('SELECT "unit_id", "unit", "is_base_unit" FROM "unit_master" WHERE "value_type_id" = $1 ORDER BY "unit"', [categoryId]);
    return rows || [];
  }

  // Dead code — 'sensors' table doesn't exist
  async serialNumberExists(serialNumber, excludeId = null) {
    return false;
  }

  // Dead code — 'sensor_readings' table doesn't exist
  async getReadings(sensorId, limit = 10000) {
    return [];
  }

  // Dead code — 'sensors' and 'sensor_readings' tables don't exist
  async addReading(sensorId, reading) {
    return null;
  }

  // Dead code — 'sensor_readings' table doesn't exist
  async getStatistics(sensorId, startDate, endDate) {
    return null;
  }

  // Dead code — 'sensor_alerts' table doesn't exist
  async getAlerts(sensorId, limit = 10) {
    return [];
  }

  // Dead code — 'sensors' and 'sensor_alerts' tables don't exist
  async createAlert(sensorId, alert) {
    return null;
  }

  async getWaterSensorsForCoach(filters = {}) {
    const { coach_id } = filters;
    const { rows } = await db.query(
      'SELECT "sensor_config_id", "sensor_id", "sensor_type_id" FROM "sensor_config" WHERE "coach_id" = $1 AND "sensor_type_id" = $2',
      [coach_id, 5]
    );
    return rows || [];
  }
}

module.exports = new SensorModel();

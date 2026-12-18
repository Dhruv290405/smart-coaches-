const BaseModel = require("./base.model");
const db = require("../config/rdsDb");

class Sensor_configModel extends BaseModel {
  constructor() {
    super("sensor_config");
  }

  async getSensorTypeId(device_id) {
    const { rows } = await db.query('SELECT "sensor_id" FROM "sensor_device_mapping" WHERE "device_id" = $1 LIMIT 1', [device_id]);
    return rows[0] ? rows[0].sensor_id : null;
  }

  async getRuleId(sensor_type_id) {
    if (sensor_type_id === null || sensor_type_id === undefined || sensor_type_id === '') return null;
    const { rows } = await db.query('SELECT "rule_id" FROM "rule_sensor_mapping" WHERE "sensor_type_id" = $1 LIMIT 1', [sensor_type_id]);
    return rows[0] ? rows[0].rule_id : null;
  }

  async insertSensorConfig({ sensor_id, device_id, sensor_type_id, rule_id, sensor_make_id, install_date, placement, location, remarks, master_module_id, coach_id }) {
    const { rows: existing } = await db.query('SELECT "sensor_config_id" FROM "sensor_config" WHERE "sensor_id" = $1 LIMIT 1', [sensor_id]);
    if (existing && existing.length > 0) throw new Error(`Sensor with ID "${sensor_id}" already exists.`);

    const { data: result } = await db.insert('sensor_config', {
      sensor_id, device_id, sensor_type_id, rule_id, sensor_make_id, install_date, placement, location, remarks, master_module_id, coach_id,
      status: 'ONLINE', created_at: new Date().toISOString(), is_active: 1
    });
    return result[0].sensor_config_id;
  }

  async getAllSensorConfigs() {
    const { rows } = await db.query(
      `SELECT sc.*, dm."tech_coach_no", dm."comm_coach_no", dm."train_no", dm."train_location"
       FROM "sensor_config" sc
       LEFT JOIN "device_master" dm ON dm."device_id" = sc."device_id"
       ORDER BY sc."sensor_config_id" DESC`
    );

    return (rows || []).map(r => ({
      ...r,
      tech_coach_no: r.tech_coach_no || '',
      comm_coach_no: r.comm_coach_no || '',
      train_no: r.train_no || '',
      train_location: r.train_location || '',
      status: r.status || (r.is_active ? 'ONLINE' : 'OFFLINE'),
      created_at: r.created_at || r.install_date || null
    }));
  }

  async noOfDevicesAttachedToModule(module_id) {
    const { rows } = await db.query('SELECT COUNT(*)::int AS count FROM "module_device_mapping" WHERE "module_id" = $1', [module_id]);
    return rows[0] ? rows[0].count : 0;
  }

  async updateSensorConfig(sensor_config_id, { sensor_id, device_id, sensor_make_id, install_date, placement, location, remarks }) {
    const { rows: existing } = await db.query(
      'SELECT "sensor_config_id" FROM "sensor_config" WHERE "sensor_id" = $1 AND "sensor_config_id" != $2 LIMIT 1',
      [sensor_id, sensor_config_id]
    );
    if (existing && existing.length > 0) throw new Error(`Sensor ID "${sensor_id}" already exists in another config.`);

    const { rows } = await db.query(
      `UPDATE "sensor_config" SET "sensor_id"=$1, "device_id"=$2, "sensor_make_id"=$3, "install_date"=$4, "placement"=$5, "location"=$6, "remarks"=$7
       WHERE "sensor_config_id"=$8 RETURNING *`,
      [sensor_id, device_id, sensor_make_id, install_date, placement, location, remarks, sensor_config_id]
    );
    return rows && rows.length > 0;
  }

  async deleteSensorConfig(sensor_config_id) {
    const { rows } = await db.query('DELETE FROM "sensor_config" WHERE "sensor_config_id" = $1 RETURNING *', [sensor_config_id]);
    console.log(`Deleted sensor config with ID ${sensor_config_id}`);
    return rows && rows.length > 0;
  }

  async getTrainAndCoachBySensorId(sensor_id) {
    const { rows } = await db.query('SELECT "coach_id" FROM "sensor_config" WHERE "sensor_id" = $1 LIMIT 1', [sensor_id]);
    const coach_id = rows[0] ? rows[0].coach_id : null;
    if (!coach_id) return null;
    return { coach_id, train_id: null };
  }
}

module.exports = new Sensor_configModel();

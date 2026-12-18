const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class DeviceModel extends BaseModel {
  constructor() {
    super('device_master');
  }

  async getAll(filters = {}, page = 1, limit = 10) {
    // Note: queries 'devices' table which is dead code (table doesn't exist)
    return [];
  }

  async getById(id) {
    const { rows } = await db.query('SELECT * FROM "device_master" WHERE "device_id" = $1 LIMIT 1', [id]);
    return rows[0] || null;
  }

  async getByMasterModuleId(master_module_id) {
    const { rows: devices } = await db.query('SELECT * FROM "device_master" WHERE "master_module_id" = $1', [master_module_id]);
    if (!devices || devices.length === 0) return [];

    const mmIds = [...new Set(devices.filter(d => d.master_module_id).map(d => d.master_module_id))];
    let mmMap = {};
    if (mmIds.length > 0) {
      const ph = mmIds.map((_, i) => `$${i + 1}`);
      const { rows: mmData } = await db.query(`SELECT * FROM "master_module" WHERE "module_id" IN (${ph.join(',')})`, mmIds);
      for (const mm of mmData || []) mmMap[mm.module_id] = mm;
    }

    const userIds = [...new Set(devices.flatMap(d => [d.created_by, d.updated_by].filter(Boolean)))];
    let userMap = {};
    if (userIds.length > 0) {
      const ph = userIds.map((_, i) => `$${i + 1}`);
      const { rows: userData } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, userIds);
      for (const u of userData || []) userMap[u.user_id] = u;
    }

    return devices.map(d => {
      const mm = d.master_module_id ? mmMap[d.master_module_id] : null;
      return {
        ...d,
        master_module_serial: mm ? mm.seriel_number : null,
        created_by_name: d.created_by ? (userMap[d.created_by]?.first_name || null) : null,
        updated_by_name: d.updated_by ? (userMap[d.updated_by]?.first_name || null) : null
      };
    });
  }

  async serialNumberExists(serialNumber, excludeId = null) {
    // 'devices' table doesn't exist - dead code
    return false;
  }

  async macAddressExists(macAddress, excludeId = null) {
    return false;
  }

  async getSensors(deviceId) {
    // 'sensors' table doesn't exist - dead code
    return [];
  }

  async getLatestReadings(deviceId, limit = 10) {
    // 'sensor_readings' table doesn't exist - dead code
    return [];
  }

  async delete(id) {
    await db.query('DELETE FROM "device_master" WHERE "device_id" = $1', [id]);
    return { status: true, message: 'Device deleted successfully' };
  }
}

module.exports = new DeviceModel();

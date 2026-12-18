const db = require('../config/rdsDb');
const BaseModel = require('./base.model');

class MasterModuleModel extends BaseModel {
  constructor() {
    super('master_module');
  }

  async createWithDevices(data, deviceIds) {
    const { rows: coachRows } = await db.query('SELECT "no_of_master_module" FROM "coach_master" WHERE "coach_id" = $1', [data.coach_id]);
    if (!coachRows || coachRows.length === 0) {
      return { error: true, message: 'Invalid coach_id provided.' };
    }

    const noOfAllowedModules = coachRows[0].no_of_master_module;

    const { rows: existingModules } = await db.query('SELECT "module_id" FROM "master_module" WHERE "coach_id" = $1', [data.coach_id]);
    const currentCount = existingModules ? existingModules.length : 0;

    if (currentCount >= noOfAllowedModules) {
      return { error: true, message: `Module limit reached for this coach (allowed: ${noOfAllowedModules}, current: ${currentCount})` };
    }

    const { data: moduleResult } = await db.insert('master_module', {
      coach_id: data.coach_id,
      module_unique_id: data.module_unique_id,
      make_model: data.make_model,
      firmware_version: data.firmware_version,
      seriel_number: data.seriel_number,
      installation_date: data.installation_date,
      location: data.location,
      placement_type: data.placement_type,
      sim_no: data.sim_no,
      recharge_date: data.recharge_date,
      service_provider_primary: data.service_provider_primary,
      service_provider_secondary: data.service_provider_secondary || null,
      activation_date: data.activation_date,
      sim_status: data.sim_status,
      battery_replacement_date: data.battery_replacement_date,
      dual_profile_supported: data.dual_profile_supported,
      lora_enabled: data.lora_enabled,
      esim_enabled: data.esim_enabled,
      battery_capacity: data.battery_capacity || null,
      battery_type: data.battery_type || null,
      battery_recharge_date: data.battery_recharge_date,
      power_supply_available: data.power_supply_available,
      created_by: data.created_by,
      created_date: data.created_date
    });
    const moduleId = moduleResult[0].module_id;

    if (deviceIds.length > 0) {
      const ph = deviceIds.map((_, i) => `$${i + 1}`);
      const { rows: validDevices } = await db.query(`SELECT "device_id" FROM "device_master" WHERE "device_id" IN (${ph.join(',')})`, deviceIds);
      const validDeviceIds = (validDevices || []).map(d => d.device_id);

      if (validDeviceIds.length !== deviceIds.length) {
        return { error: true, message: 'Some device_ids are invalid or do not exist in device_master' };
      }

      const values = validDeviceIds.map(deviceId => ({ module_id: moduleId, device_id: deviceId }));
      await db.insert('module_device_mapping', values);
    }

    return { error: false, moduleId };
  }

  async findByUserId(userId) {
    const { rows: modules } = await db.query('SELECT * FROM "master_module" ORDER BY "module_id"');
    if (!modules || modules.length === 0) return [];

    const coachIds = [...new Set(modules.map(m => m.coach_id).filter(Boolean))];
    const moduleIds = modules.map(m => m.module_id);

    let coaches = [];
    if (coachIds.length > 0) {
      const ph = coachIds.map((_, i) => `$${i + 1}`);
      const { rows } = await db.query(`SELECT * FROM "coach_master" WHERE "coach_id" IN (${ph.join(',')})`, coachIds);
      coaches = rows || [];
    }

    const trainIds = [...new Set(coaches.map(c => c.train_id).filter(Boolean))];
    let trains = [];
    if (trainIds.length > 0) {
      const ph = trainIds.map((_, i) => `$${i + 1}`);
      const { rows } = await db.query(`SELECT * FROM "train_master" WHERE "train_id" IN (${ph.join(',')})`, trainIds);
      trains = rows || [];
    }

    const { rows: userTrainMappings } = await db.query('SELECT "train_id" FROM "user_train_mapping" WHERE "user_id" = $1', [userId]);
    const mappedTrainIds = new Set((userTrainMappings || []).map(utm => utm.train_id));

    let devMappings = [];
    if (moduleIds.length > 0) {
      const ph = moduleIds.map((_, i) => `$${i + 1}`);
      const { rows } = await db.query(`SELECT * FROM "module_device_mapping" WHERE "module_id" IN (${ph.join(',')})`, moduleIds);
      devMappings = rows || [];
    }
    const deviceIdsFromMapping = [...new Set(devMappings.map(dm => dm.device_id).filter(Boolean))];

    let devices = [];
    if (deviceIdsFromMapping.length > 0) {
      const ph = deviceIdsFromMapping.map((_, i) => `$${i + 1}`);
      const { rows } = await db.query(`SELECT * FROM "device_master" WHERE "device_id" IN (${ph.join(',')})`, deviceIdsFromMapping);
      devices = rows || [];
    }

    const userIds = new Set();
    modules.forEach(m => { if (m.created_by) userIds.add(m.created_by); if (m.updated_by) userIds.add(m.updated_by); });
    coaches.forEach(c => { if (c.created_by) userIds.add(c.created_by); if (c.updated_by) userIds.add(c.updated_by); });
    trains.forEach(t => { if (t.created_by) userIds.add(t.created_by); if (t.updated_by) userIds.add(t.updated_by); });

    let userMap = {};
    if (userIds.size > 0) {
      const ids = [...userIds];
      const ph = ids.map((_, i) => `$${i + 1}`);
      const { rows } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, ids);
      for (const u of rows || []) userMap[u.user_id] = u.first_name;
    }

    const coachMap = {};
    coaches.forEach(c => { coachMap[c.coach_id] = c; });
    const trainMap = {};
    trains.forEach(t => { trainMap[t.train_id] = t; });
    const devMap = {};
    devices.forEach(d => { devMap[d.device_id] = d; });
    const moduleDeviceMap = {};
    devMappings.forEach(dm => {
      if (!moduleDeviceMap[dm.module_id]) moduleDeviceMap[dm.module_id] = [];
      moduleDeviceMap[dm.module_id].push(dm);
    });

    const rows = [];
    for (const mm of modules) {
      const coach = coachMap[mm.coach_id] || {};
      const train = trainMap[coach.train_id] || {};
      const moduleDevices = moduleDeviceMap[mm.module_id] || [];
      const baseRow = {
        ...mm,
        coach_id: coach.coach_id,
        coach_unique_id: coach.coach_unique_id,
        coach_display_id: coach.coach_display_id,
        position: coach.position,
        train_id: train.train_id,
        train_number: train.train_number,
        train_name: train.train_name,
        module_created_by_name: userMap[mm.created_by] || null,
        module_updated_by_name: userMap[mm.updated_by] || null,
        coach_created_by_name: userMap[coach.created_by] || null,
        coach_updated_by_name: userMap[coach.updated_by] || null,
        train_created_by_name: userMap[train.created_by] || null,
        train_updated_by_name: userMap[train.updated_by] || null,
        is_train_mapped_to_user: train.train_id ? (mappedTrainIds.has(train.train_id) ? 1 : 0) : 0
      };

      if (moduleDevices.length === 0) {
        rows.push({ ...baseRow, mapped_device_id: null, device_unique_id: null, device_short_name: null, device_full_name: null });
      } else {
        for (const dm of moduleDevices) {
          const device = devMap[dm.device_id] || {};
          rows.push({ ...baseRow, mapped_device_id: device.device_id || null, device_unique_id: device.device_unique_id || null, device_short_name: device.short_name || null, device_full_name: device.full_name || null });
        }
      }
    }

    return rows;
  }

  async findByCoachId(coach_id) {
    const { rows: modules } = await db.query('SELECT * FROM "master_module" WHERE "coach_id" = $1', [coach_id]);
    if (!modules || modules.length === 0) return [];

    const { rows: coachRows } = await db.query('SELECT "coach_unique_id" FROM "coach_master" WHERE "coach_id" = $1 LIMIT 1', [coach_id]);
    const coach = coachRows[0];

    return modules.map(m => ({ ...m, coach_unique_id: coach?.coach_unique_id || null }));
  }

  async noOfDevicesAttachedToModule(module_id) {
    const { rows } = await db.query('SELECT "device_id" FROM "module_device_mapping" WHERE "module_id" = $1', [module_id]);
    return rows ? rows.length : 0;
  }

  async updateWithDevices(moduleId, data, deviceIds) {
    await db.update('master_module', data, { module_id: moduleId });

    if (deviceIds.length > 0) {
      const ph = deviceIds.map((_, i) => `$${i + 1}`);
      const { rows: validDevices } = await db.query(`SELECT "device_id" FROM "device_master" WHERE "device_id" IN (${ph.join(',')})`, deviceIds);
      const validDeviceIds = (validDevices || []).map(d => d.device_id);
      if (validDeviceIds.length !== deviceIds.length) {
        throw new Error('Some device_ids are invalid or do not exist in device_master');
      }

      await db.query('DELETE FROM "module_device_mapping" WHERE "module_id" = $1', [moduleId]);
      const values = validDeviceIds.map(deviceId => ({ module_id: moduleId, device_id: deviceId }));
      await db.insert('module_device_mapping', values);
    } else {
      await db.query('DELETE FROM "module_device_mapping" WHERE "module_id" = $1', [moduleId]);
    }
  }

  async deleteById(moduleId) {
    await db.query('DELETE FROM "module_device_mapping" WHERE "module_id" = $1', [moduleId]);
    await db.query('DELETE FROM "master_module" WHERE "module_id" = $1', [moduleId]);
  }

  async exists(moduleId) {
    const { rows } = await db.query('SELECT "module_id" FROM "master_module" WHERE "module_id" = $1 LIMIT 1', [moduleId]);
    return rows.length > 0;
  }
}

module.exports = new MasterModuleModel();

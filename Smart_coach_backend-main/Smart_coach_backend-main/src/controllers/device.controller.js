const { validationResult } = require('express-validator');
const { successResponse, errorResponse } = require('../utils/response');
const deviceModel = require('../models/device.model');
const masterModuleModel = require('../models/master-module.model');
const deviceTypeModel = require('../models/master.model').deviceTypeModel;
const db = require('../config/rdsDb');
const rbac = require('../utils/rbac');
const { toMySQLDatetime } = require('../middleware/datetime');


const deviceController = {
  async getAllDevices(req, res, next) {
    try {
      const {
        master_module_id,
        device_type_id,
        status,
        search
      } = req.query;

      const params = [];
      const conditions = [];
      let moduleDeviceIds = null;

      if (master_module_id) {
        const { rows: mappings } = await db.query('SELECT "device_id" FROM "module_device_mapping" WHERE "module_id" = $1', [master_module_id]);
        moduleDeviceIds = [...new Set((mappings || []).map(m => m.device_id).filter(Boolean))];
        if (moduleDeviceIds.length === 0) return successResponse(res, 'Devices retrieved successfully', []);
        const ph = moduleDeviceIds.map(id => { params.push(id); return `$${params.length}`; });
        conditions.push(`"device_id" IN (${ph.join(',')})`);
      }
      if (device_type_id) { params.push(device_type_id); conditions.push(`"device_type_id" = $${params.length}`); }
      if (status) { params.push(status); conditions.push(`"status" = $${params.length}`); }
      if (search) {
        const term = `%${search}%`;
        params.push(term, term, term);
        conditions.push(`("name" ILIKE $${params.length - 2} OR "serial_number" ILIKE $${params.length - 1} OR "mac_address" ILIKE $${params.length})`);
      }

      let sql = 'SELECT * FROM "device_master"';
      if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
      const { rows: devices } = await db.query(sql, params);

      const moduleIds = [...new Set([
        ...(moduleDeviceIds ? [master_module_id] : []),
        ...(devices || []).map(d => d.master_module_id).filter(Boolean),
      ])];
      const userIds = [...new Set((devices || []).flatMap(d => [d.created_by, d.updated_by].filter(Boolean)))];

      let mmMap = {};
      if (moduleIds.length > 0) {
        const ph = moduleIds.map((_, i) => `$${i + 1}`);
        const { rows: mods } = await db.query(`SELECT * FROM "master_module" WHERE "module_id" IN (${ph.join(',')})`, moduleIds);
        for (const m of mods || []) mmMap[m.module_id] = m;
      }
      let userMap = {};
      if (userIds.length > 0) {
        const ph = userIds.map((_, i) => `$${i + 1}`);
        const { rows: users } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, userIds);
        for (const u of users || []) userMap[u.user_id] = u.first_name;
      }
      const coachIds = [...new Set(Object.values(mmMap).map(m => m.coach_id).filter(Boolean))];
      let coachMap = {};
      if (coachIds.length > 0) {
        const ph = coachIds.map((_, i) => `$${i + 1}`);
        const { rows: coaches } = await db.query(`SELECT * FROM "coach_master" WHERE "coach_id" IN (${ph.join(',')})`, coachIds);
        for (const c of coaches || []) coachMap[c.coach_id] = c;
      }
      const trainIds = [...new Set(Object.values(coachMap).map(c => c.train_id).filter(Boolean))];
      let trainMap = {};
      if (trainIds.length > 0) {
        const ph = trainIds.map((_, i) => `$${i + 1}`);
        const { rows: trains } = await db.query(`SELECT "train_id", "train_number", "train_name", "region_id", "origination_region_id" FROM "train_master" WHERE "train_id" IN (${ph.join(',')})`, trainIds);
        for (const t of trains || []) trainMap[t.train_id] = t;
      }

      let device_master = (devices || []).map(d => {
        const moduleId = d.master_module_id || (moduleDeviceIds ? Number(master_module_id) : null);
        const mm = mmMap[moduleId] || {};
        const coach = coachMap[mm.coach_id] || {};
        const train = trainMap[coach.train_id] || {};
        return {
          ...d,
          master_module_id: moduleId,
          train_id: coach.train_id || null,
          master_module_serial: mm.seriel_number || null,
          coach_unique_id: coach.coach_unique_id || null,
          train_number: train.train_number || null,
          train_name: train.train_name || null,
          device_type_name: d.full_name || null,
          device_model: d.short_name || null,
          created_by: userMap[d.created_by] ?? null,
          updated_by: userMap[d.updated_by] ?? null,
        };
      });

      const scopedRegionIds = await rbac.getScopedRegionIds(req.user);
      if (scopedRegionIds && !moduleDeviceIds) {
        if (scopedRegionIds.length === 0) {
          device_master = [];
        } else {
          device_master = device_master.filter(d =>
            rbac.trainBelongsToRegions(trainMap, d.train_id, scopedRegionIds) === true
          );
        }
      }

      return successResponse(res, 'Devices retrieved successfully', device_master);
    } catch (error) {
      next(error);
    }
  },

  async getDeviceById(req, res, next) {
    try {
      const { id } = req.params;
      const device = await deviceModel.getById(id);

      if (!device) {
        return errorResponse(res, 'Device not found', 404);
      }

      const [sensors, latestReadings] = await Promise.all([
        deviceModel.getSensors(id),
        deviceModel.getLatestReadings(id)
      ]);

      return successResponse(res, 'Device retrieved successfully', {
        ...device,
        sensors,
        latest_readings: latestReadings
      });
    } catch (error) {
      next(error);
    }
  },

  async getDevicesByMasterModuleId(req, res, next) {
    try {
      const { master_module_id } = req.params;
  
      if (!master_module_id) {
        return errorResponse(res, 'master_module_id is required', 400);
      }
  
      const devices = await deviceModel.getByMasterModuleId(master_module_id);
  
      if (!devices || devices.length === 0) {
        return errorResponse(res, 'No devices found for the given master_module_id', 404);
      }
  
      return successResponse(res, 'Devices retrieved successfully', devices);
    } catch (error) {
      next(error);
    }
  },  
  async createDevice(req, res, next) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const created_by = req.user.user_id;

      const {
        device_unique_id,
        data_type,
        time_unit,
        description,
        is_active,
        frequency_secs,
        full_name,
        short_name,
        no_of_sensors
      } = req.body;

      const { rows: existing } = await db.query('SELECT "device_id" FROM "device_master" WHERE "device_unique_id" = $1 LIMIT 1', [device_unique_id]);

      if (existing && existing.length > 0) {
        return res.status(409).json({
          success: false,
          message: 'Device with this unique ID already exists.'
        });
      }

      const created_at = toMySQLDatetime();

      const { data: result } = await db.insert('device_master', {
        device_unique_id,
        data_type: data_type ?? null,
        time_unit,
        description: description || null,
        created_by,
        created_at,
        is_active,
        frequency_secs: frequency_secs ?? null,
        full_name,
        short_name,
        no_of_sensors
      });

      const finalData = {
        device_unique_id,
        data_type: data_type ?? null,
        time_unit,
        description,
        created_at,
        created_by,
        is_active,
        frequency_secs: frequency_secs ?? null,
        full_name,
        short_name,
        no_of_sensors
      };

      return successResponse(
        res,
        'Device created successfully',
        {
          id: result[0].device_id,
          ...finalData
        },
        201
      );
    } catch (error) {
      next(error);
    }
  },

  async validateMasterModule(master_module_id) {
    if (master_module_id) {
      const masterModule = await masterModuleModel.getById(master_module_id);
      if (!masterModule) {
        throw new Error('Master module not found');
      }
    }
    return true;
  },

  async validateDeviceType(device_type_id) {
    if (device_type_id) {
      const deviceType = await deviceTypeModel.getById(device_type_id);
      if (!deviceType) {
        throw new Error('Device type not found');
      }
    }
    return true;
  },

  async validateSerialNumber(serial_number, deviceId, existingSerial) {
    if (serial_number && serial_number !== existingSerial) {
      const serialExists = await deviceModel.serialNumberExists(serial_number, deviceId);
      if (serialExists) {
        throw new Error('A device with this serial number already exists');
      }
    }
  },

  async validateMacAddress(mac_address, deviceId, existingMac) {
    if (mac_address !== undefined && mac_address !== existingMac && mac_address) {
      const macExists = await deviceModel.macAddressExists(mac_address, deviceId);
      if (macExists) {
        throw new Error('A device with this MAC address already exists');
      }
    }
  },

  prepareDeviceUpdateData(updates, existingDevice) {
    return {
      master_module_id: updates.master_module_id ?? existingDevice.master_module_id,
      device_type_id: updates.device_type_id ?? existingDevice.device_type_id,
      name: updates.name || existingDevice.name,
      serial_number: updates.serial_number || existingDevice.serial_number,
      mac_address: updates.mac_address ?? existingDevice.mac_address,
      firmware_version: updates.firmware_version ?? existingDevice.firmware_version,
      ip_address: updates.ip_address ?? existingDevice.ip_address,
      status: updates.status || existingDevice.status,
      description: updates.description ?? existingDevice.description,
      installation_date: updates.installation_date ?? existingDevice.installation_date,
      last_maintenance_date: updates.last_maintenance_date ?? existingDevice.last_maintenance_date,
      calibration_date: updates.calibration_date ?? existingDevice.calibration_date,
      calibration_due_date: updates.calibration_due_date ?? existingDevice.calibration_due_date,
      updated_at: new Date()
    };
  },

  async updateDevice(req, res, next) {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ errors: errors.array() });
      }

      const updated_by = req.user.user_id;
      const device_id = req.params.id;

      const {
        device_unique_id,
        data_type,
        time_unit,
        description,
        is_active,
        frequency_secs,
        full_name,
        short_name,
        no_of_sensors
      } = req.body;

      const { rows: existingDevice } = await db.query('SELECT * FROM "device_master" WHERE "device_id" = $1', [device_id]);

      if (!existingDevice || existingDevice.length === 0) {
        return res.status(404).json({ success: false, message: 'Device not found' });
      }

      const { rows: conflict } = await db.query('SELECT "device_id" FROM "device_master" WHERE "device_unique_id" = $1 AND "device_id" != $2 LIMIT 1', [device_unique_id, device_id]);

      if (conflict && conflict.length > 0) {
        return res.status(409).json({ success: false, message: 'Another device with this unique ID already exists.' });
      }

      const updated_at = toMySQLDatetime();

      await db.update('device_master', {
        device_unique_id, data_type, time_unit,
        description: description || null, updated_by, updated_at, is_active,
        frequency_secs: frequency_secs ?? null, full_name, short_name, no_of_sensors
      }, { device_id });

      const responseData = {
        device_id,
        device_unique_id,
        data_type,
        time_unit,
        description,
        is_active,
        frequency_secs: frequency_secs ?? null,
        full_name,
        short_name,
        updated_by,
        updated_at,
        no_of_sensors
      };

      return successResponse(
        res,
        'Device updated successfully',
        responseData,
        200
      );

    } catch (error) {
      next(error);
    }
  },

  async deleteDevice(req, res, next) {
    try {
      const { id } = req.params;

      const device = await deviceModel.getById(id);
      if (!device) {
        return errorResponse(res, 'Device not found', 404);
      }

      await deviceModel.delete(id);
      
      return successResponse(res, 'Device deleted successfully', null, 200);
    } catch (error) {
      next(error);
    }
  },

  async getDeviceStatus(req, res, next) {
    try {
      const { id } = req.params;

      const device = await deviceModel.getById(id);
      if (!device) {
        return errorResponse(res, 'Device not found', 404);
      }

      const latestReadings = await deviceModel.getLatestReadings(id, 50);

      const status = {
        device_id: device.id,
        device_name: device.name,
        status: 'ONLINE',
        last_reading: latestReadings[0] ? latestReadings[0].reading_time : null,
        battery_level: null,
        signal_strength: null,
        readings: latestReadings
      };

      if (latestReadings.length === 0) {
        status.status = 'NO_DATA';
      } else {
        const hasError = latestReadings.some(reading => reading.error_code);
        if (hasError) {
          status.status = 'ERROR';
        }

        const batteryReading = latestReadings.find(r => r?.sensor_name?.toLowerCase().includes('battery'));
        const signalReading = latestReadings.find(r => r?.sensor_name?.toLowerCase().includes('signal'));

        status.battery_level = batteryReading?.value;
        status.signal_strength = signalReading?.value;
      }

      return successResponse(res, 'Device status retrieved successfully', status);
    } catch (error) {
      next(error);
    }
  }
};

module.exports = deviceController;

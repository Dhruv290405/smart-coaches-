const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class TrainModel extends BaseModel {
  constructor() {
    super('train_master');
  }

  async createTrain(data) {
    const created_at = new Date().toISOString();

    const { data: trainData } = await db.insert('train_master', {
      train_number: data.train_number,
      train_name: data.train_name,
      origination_region_id: data.origination_region_id,
      region_id: data.region_id,
      departure_station_id: data.departure_station_id,
      destination_station_id: data.destination_station_id,
      no_of_coaches: data.no_of_coaches,
      line: data.line,
      train_operator: data.train_operator,
      engine_number: data.engine_number,
      created_by: data.created_by,
      created_at: created_at
    });

    const train_id = trainData[0].train_id;

    if (data.coaches.length > 0) {
      for (const coach of data.coaches) {
        const { rows } = await db.query(
          'SELECT "coach_id" FROM "coach_master" WHERE "coach_unique_id" = $1 LIMIT 1',
          [coach.coach_unique_id]
        );
        const coachRow = rows[0] || null;

        if (!coachRow) {
          await db.insert('coach_master', {
            entity_type: coach.entity_type,
            coach_unique_id: coach.coach_unique_id,
            coach_display_id: coach.coach_display_id,
            position: coach.position,
            train_id: train_id,
            created_by: data.created_by,
            created_date: created_at
          });
        } else {
          await db.update('coach_master', {
            entity_type: coach.entity_type,
            train_id: train_id,
            coach_display_id: coach.coach_display_id,
            position: coach.position,
            updated_by: data.created_by,
            updated_date: created_at
          }, { coach_id: coachRow.coach_id });
        }
      }
    }

    return train_id;
  }

  async getAllTrains() {
    const { rows: trains } = await db.query('SELECT * FROM "train_master" ORDER BY "train_id"');
    if (!trains || trains.length === 0) return [];

    const userIds = [...new Set(trains.flatMap(t => [t.created_by, t.updated_by].filter(v => /^\d+$/.test(String(v || '')))))];
    const regionIds = [...new Set(trains.flatMap(t => [t.origination_region_id, t.region_id].filter(Boolean)))];
    const stationIds = [...new Set(trains.flatMap(t => [t.departure_station_id, t.destination_station_id].filter(Boolean)))];

    let userMap = {};
    if (userIds.length > 0) {
      const ph = userIds.map((_, i) => `$${i + 1}`);
      const { rows: users } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, userIds);
      for (const u of users || []) userMap[u.user_id] = u;
    }

    const userName = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const match = userMap[value];
      if (match) return match.first_name;
      return /^\d+$/.test(String(value)) ? null : String(value);
    };

    const numericRegionIds = regionIds.filter(id => /^\d+$/.test(String(id))).map(Number);
    const numericStationIds = stationIds.filter(id => /^\d+$/.test(String(id))).map(Number);

    let regionMap = {};
    if (numericRegionIds.length > 0) {
      const ph = numericRegionIds.map((_, i) => `$${i + 1}`);
      const { rows: regions } = await db.query(`SELECT "region_id", "name" FROM "region_master" WHERE "region_id" IN (${ph.join(',')})`, numericRegionIds);
      for (const r of regions || []) regionMap[r.region_id] = r;
    }

    let stationMap = {};
    if (numericStationIds.length > 0) {
      const ph = numericStationIds.map((_, i) => `$${i + 1}`);
      const { rows: stations } = await db.query(`SELECT "region_id", "name" FROM "stations" WHERE "region_id" IN (${ph.join(',')})`, numericStationIds);
      for (const st of stations || []) stationMap[st.region_id] = st;
    }

    const stationName = (id) => {
      if (id === null || id === undefined || id === '') return null;
      const match = stationMap[id] || regionMap[id];
      return match ? match.name : String(id);
    };

    const trainIds = trains.map(t => t.train_id);
    let coachesByTrain = {};
    if (trainIds.length > 0) {
      const ph = trainIds.map((_, i) => `$${i + 1}`);
      const { rows: coaches } = await db.query(`SELECT * FROM "coach_master" WHERE "train_id" IN (${ph.join(',')}) ORDER BY "position"`, trainIds);
      for (const c of coaches || []) {
        if (!coachesByTrain[c.train_id]) coachesByTrain[c.train_id] = [];
        coachesByTrain[c.train_id].push(c);
      }
    }

    const rows = [];
    for (const t of trains) {
      const coaches = coachesByTrain[t.train_id] || [];
      const baseRow = {
        train_id: t.train_id,
        train_number: t.train_number,
        train_name: t.train_name,
        origination_region_id: t.origination_region_id,
        region_id: t.region_id,
        departure_station_id: t.departure_station_id,
        destination_station_id: t.destination_station_id,
        no_of_coaches: t.no_of_coaches != null ? t.no_of_coaches : coaches.length,
        line: t.line,
        train_operator: t.train_operator,
        engine_number: t.engine_number,
        created_at: t.created_at,
        updated_at: t.updated_at,
        created_by: userName(t.created_by),
        updated_by: userName(t.updated_by),
        origination_region_name: t.origination_region_id ? (regionMap[t.origination_region_id]?.name || null) : null,
        region_name: t.region_id ? (regionMap[t.region_id]?.name || null) : null,
        departure_station_name: stationName(t.departure_station_id),
        destination_station_name: stationName(t.destination_station_id),
      };
      for (const c of coaches) {
        rows.push({ ...baseRow, coach_id: c.coach_id, coach_unique_id: c.coach_unique_id, coach_display_id: c.coach_display_id, entity_type: c.entity_type, position: c.position });
      }
      if (coaches.length === 0) {
        rows.push({ ...baseRow, coach_id: null, coach_unique_id: null, coach_display_id: null, entity_type: null, position: null });
      }
    }

    return rows;
  }

  async updateTrain(data) {
    const updated_at = new Date().toISOString();

    await db.update('train_master', {
      train_number: data.train_number,
      train_name: data.train_name,
      origination_region_id: data.origination_region_id,
      region_id: data.region_id,
      departure_station_id: data.departure_station_id,
      destination_station_id: data.destination_station_id,
      no_of_coaches: data.no_of_coaches,
      line: data.line,
      train_operator: data.train_operator,
      engine_number: data.engine_number,
      updated_by: data.updated_by,
      updated_at: updated_at
    }, { train_id: data.train_id });

    await db.query('DELETE FROM "train_coach_mapping" WHERE "train_id" = $1', [data.train_id]);

    if (data.coaches?.length > 0) {
      for (const coach of data.coaches) {
        const { rows } = await db.query('SELECT "coach_id" FROM "coach_master" WHERE "coach_unique_id" = $1 LIMIT 1', [coach.coach_unique_id]);
        const coachRow = rows[0];
        if (!coachRow) throw new Error(`Coach with unique number ${coach.coach_unique_id} not found.`);

        await db.insert('train_coach_mapping', {
          train_id: data.train_id,
          coach_id: coachRow.coach_id,
          coach_display_id: coach.coach_display_id,
          position: coach.position,
          is_active: 1
        });
      }
    }
  }

  async deleteTrain(train_id, updated_by) {
    await db.query('DELETE FROM "train_coach_mapping" WHERE "train_id" = $1', [train_id]);
    await db.query('DELETE FROM "train_master" WHERE "train_id" = $1', [train_id]);
  }

  async getAll(filters = {}) {
    const hasRegionFilter = Array.isArray(filters.region_ids) && filters.region_ids.length > 0;

    const buildQuery = (withRegionFilter) => {
      const params = [];
      const conditions = [];
      if (withRegionFilter) {
        const ph = filters.region_ids.map(id => { params.push(id); return `$${params.length}`; });
        conditions.push(`("region_id" IN (${ph.join(',')}) OR "origination_region_id" IN (${ph.join(',')}))`);
      }
      if (filters.search) {
        const term = `%${filters.search}%`;
        params.push(term, term);
        conditions.push(`("train_number" ILIKE $${params.length - 1} OR "train_name" ILIKE $${params.length})`);
      }
      let sql = 'SELECT * FROM "train_master"';
      if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
      sql += ' ORDER BY "train_id"';
      return db.query(sql, params);
    };

    let { rows: trains } = await buildQuery(hasRegionFilter);

    if (hasRegionFilter && (!trains || trains.length === 0)) {
      const fallback = await buildQuery(false);
      trains = fallback.rows;
    }

    if (!trains || trains.length === 0) return [];

    const regionIds = [...new Set(trains.flatMap(t => [t.origination_region_id, t.region_id, t.departure_station_id, t.destination_station_id].filter(Boolean)))];

    let regionMap = {};
    if (regionIds.length > 0) {
      const ph = regionIds.map((_, i) => `$${i + 1}`);
      const { rows: regions } = await db.query(`SELECT "region_id", "name" FROM "region_master" WHERE "region_id" IN (${ph.join(',')})`, regionIds);
      for (const r of regions || []) regionMap[r.region_id] = r;
    }

    const normalizeRegionId = (value) => {
      if (value === null || value === undefined || value === '') return null;
      const numericValue = Number(value);
      return Number.isFinite(numericValue) ? numericValue : null;
    };

    return trains.map(t => ({
      ...t,
      origination_region_id: normalizeRegionId(t.origination_region_id),
      region_id: normalizeRegionId(t.region_id),
      origination_region_name: t.origination_region_id ? (regionMap[t.origination_region_id]?.name || null) : null,
      region_name: t.region_id ? (regionMap[t.region_id]?.name || null) : null,
      departure_station_name: t.departure_station_id ? (regionMap[t.departure_station_id]?.name || null) : null,
      destination_station_name: t.destination_station_id ? (regionMap[t.destination_station_id]?.name || null) : null
    }));
  }

  async getTrainsMappedToUser(userId) {
    const { rows: specialTrainRows } = await db.query(
      'SELECT "train_id" FROM "user_train_mapping" WHERE "user_id" = $1 AND "train_id" = -1', [userId]
    );

    if (specialTrainRows && specialTrainRows.length > 0) {
      const { rows: regionRows } = await db.query('SELECT "region_id" FROM "user_region_mapping" WHERE "user_id" = $1', [userId]);
      const regionIds = (regionRows || []).map(r => r.region_id);
      if (regionIds.length === 0) return [];
      const ph = regionIds.map((_, i) => `$${i + 1}`);
      const { rows: trains } = await db.query(`SELECT * FROM "train_master" WHERE "origination_region_id" IN (${ph.join(',')}) ORDER BY "train_number"`, regionIds);
      return trains || [];
    }

    const { rows: mappedTrainIds } = await db.query('SELECT "train_id" FROM "user_train_mapping" WHERE "user_id" = $1', [userId]);
    const allowedIds = (mappedTrainIds || []).map(r => r.train_id);
    if (allowedIds.length === 0) return [];
    const ph = allowedIds.map((_, i) => `$${i + 1}`);
    const { rows } = await db.query(`SELECT * FROM "train_master" WHERE "train_id" IN (${ph.join(',')}) ORDER BY "train_number"`, allowedIds);
    return rows || [];
  }

  async updateTrainUserMapping(userId, trainIds) {
    await db.query('DELETE FROM "user_train_mapping" WHERE "user_id" = $1', [userId]);
    if (trainIds.length > 0) {
      const values = trainIds.map(trainId => ({ user_id: userId, train_id: trainId }));
      await db.insert('user_train_mapping', values);
    }
  }

  async getById(id) {
    const { rows } = await db.query('SELECT * FROM "train_master" WHERE "train_id" = $1 LIMIT 1', [id]);
    const train = rows[0] || null;
    if (!train) return null;

    // zones, divisions, regions tables are dead code - don't exist
    let zone_name = null, division_name = null, region_name = null;

    if (train.origination_region_id) {
      const { rows: regs } = await db.query('SELECT "name" FROM "region_master" WHERE "region_id" = $1 LIMIT 1', [train.origination_region_id]);
      region_name = regs[0]?.name || null;
    }

    return { ...train, zone_name, division_name, region_name };
  }

  async getCoaches(trainId) {
    // 'coaches' table exists but is empty; coach_master holds the real data
    const { rows } = await db.query('SELECT * FROM "coach_master" WHERE "train_id" = $1 ORDER BY "position"', [trainId]);
    return rows || [];
  }

  async trainNumberExists(train_number, excludeId = null) {
    const params = [train_number];
    let sql = 'SELECT "train_id" FROM "train_master" WHERE "train_number" = $1';
    if (excludeId) { params.push(excludeId); sql += ` AND "train_id" != $2`; }
    const { rows } = await db.query(sql, params);
    return rows.length > 0;
  }

  async getTrainsForUsers() {
    const { rows } = await db.query('SELECT "train_id", "train_number", "train_name" FROM "train_master"');
    return rows || [];
  }
}

module.exports = new TrainModel();

const BaseModel = require("./base.model");
const db = require("../config/rdsDb");

class CoachModel extends BaseModel {
  constructor() {
    super("coaches");
  }

  async _resolveMake(make) {
    const raw = make === null || make === undefined ? "" : String(make).trim();
    if (raw === "" || ["null", "undefined"].includes(raw.toLowerCase())) return { id: null, name: null };
    const numericId = Number(raw);
    if (Number.isInteger(numericId) && numericId > 0) {
      const { rows } = await db.query('SELECT "id", "name" FROM "coach_make" WHERE "id" = $1 LIMIT 1', [numericId]);
      if (rows[0]) return { id: rows[0].id, name: rows[0].name };
      return { id: numericId, name: null };
    }
    const { rows } = await db.query('SELECT "id", "name" FROM "coach_make" WHERE "name" ILIKE $1 LIMIT 1', [raw]);
    if (rows[0]) return { id: rows[0].id, name: rows[0].name };
    return { id: null, name: raw };
  }

  async _resolveType(type) {
    const raw = type === null || type === undefined ? "" : String(type).trim();
    if (raw === "" || ["null", "undefined"].includes(raw.toLowerCase())) return { id: null, code: null };
    const numericId = Number(raw);
    if (Number.isInteger(numericId) && numericId > 0) {
      const { rows } = await db.query('SELECT "id", "code" FROM "coach_type" WHERE "id" = $1 LIMIT 1', [numericId]);
      if (rows[0]) return { id: rows[0].id, code: rows[0].code };
      return { id: numericId, code: null };
    }
    const { rows } = await db.query('SELECT "id", "code" FROM "coach_type" WHERE "code" ILIKE $1 LIMIT 1', [raw]);
    if (rows[0]) return { id: rows[0].id, code: rows[0].code };
    return { id: null, code: raw };
  }

  async createCoach(data) {
    const created_date = new Date().toISOString();

    const { rows: existing } = await db.query('SELECT "coach_id" FROM "coach_master" WHERE "coach_unique_id" = $1 LIMIT 1', [data.coach_unique_id]);
    if (existing[0]) throw new Error(`Coach with unique ID "${data.coach_unique_id}" already exists.`);

    const make = await this._resolveMake(data.make_of_coach);
    const type = await this._resolveType(data.type_of_coach);

    const { data: coachData } = await db.insert("coach_master", {
      entity_type: data.entity_type,
      coach_unique_id: data.coach_unique_id,
      coach_display_id: data.coach_display_id,
      make_of_coach_id: make.id,
      make_of_coach_name: make.name,
      type_of_coach_id: type.id,
      type_of_coach_code: type.code,
      manufacturing_year: data.manufacturing_year,
      no_of_master_module: data.no_of_master_module,
      coach_status: data.coach_status,
      created_by: data.created_by,
      created_date: created_date
    });

    return coachData[0].coach_id;
  }

  async updateCoach(data) {
    const { rows: dup } = await db.query('SELECT "coach_id" FROM "coach_master" WHERE "coach_unique_id" = $1 AND "coach_id" != $2 LIMIT 1', [data.coach_unique_id, data.coach_id]);
    if (dup[0]) throw new Error(`Coach Unique ID "${data.coach_unique_id}" is already used by another coach.`);

    const make = await this._resolveMake(data.make_of_coach);
    const type = await this._resolveType(data.type_of_coach);

    await db.update("coach_master", {
      entity_type: data.entity_type,
      coach_unique_id: data.coach_unique_id,
      coach_display_id: data.coach_display_id,
      make_of_coach_id: make.id,
      make_of_coach_name: make.name,
      type_of_coach_id: type.id,
      type_of_coach_code: type.code,
      manufacturing_year: data.manufacturing_year,
      position: data.position,
      no_of_master_module: data.no_of_master_module,
      coach_status: data.coach_status,
      updated_by: data.updated_by
    }, { coach_id: data.coach_id });

    return true;
  }

  async deleteCoach(coach_id) {
    await db.query('UPDATE "master_module" SET "coach_id" = NULL WHERE "coach_id" = $1', [coach_id]);
    const { rows } = await db.query('DELETE FROM "coach_master" WHERE "coach_id" = $1 RETURNING *', [coach_id]);
    return rows.length > 0;
  }

  async coachNumberExists(trainId, coachNumber, excludeId = null) {
    const params = [trainId, coachNumber];
    let sql = 'SELECT "id" FROM "coaches" WHERE "train_id" = $1 AND "coach_number" = $2';
    if (excludeId) { params.push(excludeId); sql += ` AND "id" != $3`; }
    const { rows } = await db.query(sql, params);
    return rows.length > 0;
  }

  async findUnmappedCoaches() {
    const { rows: mappedIds } = await db.query('SELECT "coach_id" FROM "master_module" WHERE "coach_id" IS NOT NULL');
    const excludedIds = mappedIds.map(m => m.coach_id);
    if (excludedIds.length === 0) {
      const { rows } = await db.query('SELECT * FROM "coach_master"');
      return rows;
    }
    const ph = excludedIds.map((_, i) => `$${i + 1}`);
    const { rows } = await db.query(`SELECT * FROM "coach_master" WHERE "coach_id" NOT IN (${ph.join(',')})`, excludedIds);
    return rows;
  }

  async getAllCoachesWithDetails() {
    const { rows } = await db.query('SELECT * FROM "coach_master"');
    if (!rows || rows.length === 0) return [];

    const makeIds = [...new Set(rows.map(r => r.make_of_coach_id).filter(Boolean))];
    const typeIds = [...new Set(rows.map(r => r.type_of_coach_id).filter(Boolean))];
    const userIds = [...new Set(rows.flatMap(r => [r.created_by, r.updated_by].filter(Boolean)))];

    let makeMap = {};
    if (makeIds.length > 0) {
      const ph = makeIds.map((_, i) => `$${i + 1}`);
      const { rows: makes } = await db.query(`SELECT "id", "name" FROM "coach_make" WHERE "id" IN (${ph.join(',')})`, makeIds);
      for (const m of makes) makeMap[m.id] = m;
    }
    let typeMap = {};
    if (typeIds.length > 0) {
      const ph = typeIds.map((_, i) => `$${i + 1}`);
      const { rows: types } = await db.query(`SELECT "id", "code" FROM "coach_type" WHERE "id" IN (${ph.join(',')})`, typeIds);
      for (const t of types) typeMap[t.id] = t;
    }
    let userMap = {};
    if (userIds.length > 0) {
      const ph = userIds.map((_, i) => `$${i + 1}`);
      const { rows: users } = await db.query(`SELECT "user_id", "first_name" FROM "user_master" WHERE "user_id" IN (${ph.join(',')})`, userIds);
      for (const u of users) userMap[u.user_id] = u;
    }

    const coachIds = rows.map(r => r.coach_id);
    let mmByCoach = {};
    if (coachIds.length > 0) {
      const ph = coachIds.map((_, i) => `$${i + 1}`);
      const { rows: modules } = await db.query(`SELECT "coach_id", "module_unique_id", "location" FROM "master_module" WHERE "coach_id" IN (${ph.join(',')})`, coachIds);
      for (const mm of modules) {
        if (!mmByCoach[mm.coach_id]) mmByCoach[mm.coach_id] = [];
        mmByCoach[mm.coach_id].push(mm);
      }
    }

    return rows.map(c => {
      const modules = mmByCoach[c.coach_id] || [];
      return {
        coach_id: c.coach_id, coach_unique_id: c.coach_unique_id, coach_display_id: c.coach_display_id,
        position: c.position, no_of_master_module: c.no_of_master_module, created_by: c.created_by,
        coach_status: c.coach_status, entity_type: c.entity_type || '', manufacturing_year: c.manufacturing_year,
        created_by_name: c.created_by ? (userMap[c.created_by]?.first_name || null) : null,
        created_date: c.created_date, updated_by: c.updated_by,
        updated_by_name: c.updated_by ? (userMap[c.updated_by]?.first_name || null) : null,
        updated_date: c.updated_date,
        make_of_coach_name: c.make_of_coach_name || (c.make_of_coach_id && makeMap[c.make_of_coach_id]?.name) || '',
        make_of_coach_id: c.make_of_coach_id,
        type_of_coach_code: c.type_of_coach_code || (c.type_of_coach_id && typeMap[c.type_of_coach_id]?.code) || '',
        type_of_coach_id: c.type_of_coach_id,
        master_module_ids: modules.map(mm => mm.module_unique_id).join(', '),
        master_module_locations: modules.map(mm => mm.location).join(', ')
      };
    });
  }

  async getCoachForTrain(trainId) {
    const { rows } = await db.query('SELECT "coach_id", "coach_unique_id" FROM "coach_master" WHERE "train_id" = $1', [trainId]);
    return rows;
  }
}

module.exports = new CoachModel();

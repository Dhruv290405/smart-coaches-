const BaseModel = require('./base.model');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/rdsDb');

class UserModel extends BaseModel {
  constructor() {
    super('user_master');
  }

  async create(userData) {
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(userData.password, salt);

    const regionForUser = Array.isArray(userData.region_id) && userData.region_id.length > 0
      ? userData.region_id[0] : (userData.region_id || null);

    const insertData = {
      first_name: userData.first_name,
      last_name: userData.last_name || null,
      email: userData.email,
      password_hash: hashedPassword,
      mobile_number: userData.mobile_number,
      gender: userData.gender || null,
      organisation_type: userData.organisation_type,
      organisation_name: userData.organisation_name || null,
      zone_id: userData.zone_id,
      division_id: userData.division_id,
      role_id: userData.role_id,
      region_id: regionForUser,
      status: userData.status || 'Inactive',
      approval_status: userData.approval_status || 'Pending',
      created_date: new Date(),
      employee_id: userData.employee_id || null,
      pan_card_no: userData.pan_card_no || null,
      aadhar_no: userData.aadhar_no || null,
      company_id: userData.company_id || null
    };
    const { data: inserted } = await db.insert('user_master', insertData);
    const user = inserted[0];
    const userId = user.user_id;

    if (userData.region_id && Array.isArray(userData.region_id) && userData.region_id.length > 0) {
      const regionValues = userData.region_id.map(rid => ({ user_id: userId, region_id: rid }));
      try { await db.insert('user_region_mapping', regionValues); } catch (e) {
        console.error("Failed to insert region mapping, continuing:", e.message);
      }
    }

    if (userData.train_ids && Array.isArray(userData.train_ids) && userData.train_ids.length > 0) {
      const trainValues = userData.train_ids.map(id => ({ user_id: userId, train_id: id }));
      try { await db.insert('user_train_mapping', trainValues); } catch (e) {
        console.error("Failed to insert train mapping, continuing:", e.message);
      }
    }

    delete user.password_hash;
    return user;
  }

  async findByEmail(email) {
    const { rows } = await db.query('SELECT * FROM "user_master" WHERE "email" = $1 LIMIT 1', [email]);
    return rows[0] || null;
  }

  async findByEmailOrMobile(identifier) {
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
    const column = isEmail ? 'email' : 'mobile_number';
    const value = isEmail ? identifier : String(identifier).replace(/[\s\-+]/g, '');
    const { rows } = await db.query(`SELECT * FROM "user_master" WHERE "${column}" = $1 LIMIT 1`, [value]);
    return rows[0] || null;
  }

  async validatePassword(user, password) {
    return await bcrypt.compare(password, user.password_hash);
  }

  generateAuthToken(user) {
    const payload = {
      user_id: user.user_id,
      email: user.email,
      role_id: user.role_id,
      zone_id: user.zone_id,
      division_id: user.division_id,
      region_id: user.region_id,
      employee_id: user.employee_id
    };

    return jwt.sign(
      payload,
      process.env.JWT_SECRET || 'your_jwt_secret',
      { expiresIn: '30d' }
    );
  }

  async getPendingUsersByScope(currentUser, filters = {}) {
    if (!currentUser || !currentUser.role_id) return [];

    const isTester = String(currentUser.email || '').trim().toLowerCase() === 'tester@example.com';

    const params = [];
    const conditions = [`u."approval_status" != 'Deleted'`];

    if (!isTester) {
      params.push(currentUser.role_id);
      conditions.push(`u."role_id" > $${params.length}`);
    }

    if (!isTester) {
      switch (currentUser.role_id) {
        case 1:
        case 2: {
          if (!currentUser.zone_id) return [];
          params.push(currentUser.zone_id);
          conditions.push(`u."zone_id" = $${params.length}`);
          break;
        }
        case 3: {
          const { rows: divisions } = await db.query('SELECT "division_id" FROM "division_master" WHERE "zone_id" = $1', [currentUser.zone_id]);
          const divisionIds = divisions.map(d => d.division_id);
          const orParts = [];
          params.push(currentUser.zone_id);
          orParts.push(`(u."role_id" = 4 AND u."zone_id" = $${params.length})`);
          if (divisionIds.length > 0) {
            const divPlaceholders = divisionIds.map(id => { params.push(id); return `$${params.length}`; });
            orParts.push(`(u."role_id" IN (5,6) AND u."division_id" IN (${divPlaceholders.join(',')}))`);
            const { rows: regions } = await db.query(`SELECT "region_id" FROM "region_master" WHERE "division_id" IN (${divPlaceholders.join(',')})`, divisionIds);
            const regionIds = regions.map(r => r.region_id);
            if (regionIds.length > 0) {
              const regPlaceholders = regionIds.map(id => { params.push(id); return `$${params.length}`; });
              orParts.push(`(u."role_id" = 7 AND u."region_id" IN (${regPlaceholders.join(',')}))`);
            }
          }
          conditions.push(`(${orParts.join(' OR ')})`);
          break;
        }
        case 4: {
          const orParts = [];
          params.push(currentUser.division_id);
          orParts.push(`(u."role_id" IN (5,6) AND u."division_id" = $${params.length})`);
          const { rows: regions } = await db.query('SELECT "region_id" FROM "region_master" WHERE "division_id" = $1', [currentUser.division_id]);
          const regionIds = regions.map(r => r.region_id);
          if (regionIds.length > 0) {
            const regPlaceholders = regionIds.map(id => { params.push(id); return `$${params.length}`; });
            orParts.push(`(u."role_id" = 7 AND u."region_id" IN (${regPlaceholders.join(',')}))`);
          }
          conditions.push(`(${orParts.join(' OR ')})`);
          break;
        }
        case 5: {
          conditions.push(`u."role_id" = 7`);
          const { rows: regions } = await db.query('SELECT "region_id" FROM "region_master" WHERE "division_id" = $1', [currentUser.division_id]);
          const regionIds = regions.map(r => r.region_id);
          if (regionIds.length > 0) {
            const regPlaceholders = regionIds.map(id => { params.push(id); return `$${params.length}`; });
            conditions.push(`u."region_id" IN (${regPlaceholders.join(',')})`);
          }
          break;
        }
        default:
          return [];
      }
    }

    if (filters.status) {
      const statuses = Array.isArray(filters.status) ? filters.status : [filters.status];
      const ph = statuses.map(s => { params.push(s); return `$${params.length}`; });
      conditions.push(`u."approval_status" IN (${ph.join(',')})`);
    }
    if (filters.organisation_type) {
      const orgTypes = Array.isArray(filters.organisation_type) ? filters.organisation_type : [filters.organisation_type];
      const ph = orgTypes.map(o => { params.push(o); return `$${params.length}`; });
      conditions.push(`u."organisation_type" IN (${ph.join(',')})`);
    }
    if (filters.from_date) {
      params.push(filters.from_date);
      conditions.push(`u."created_date" >= $${params.length}`);
    }
    if (filters.to_date) {
      params.push(filters.to_date);
      conditions.push(`u."created_date" <= $${params.length}`);
    }

    const sql = `
      SELECT u.user_id, u.first_name, u.last_name, u.email, u.mobile_number,
             u.organisation_type, u.created_date, u.employee_id, u.zone_id,
             u.division_id, u.pan_card_no, u.aadhar_no, u.role_id, u.approval_status,
             u.region_id,
             ro.name AS role_name,
             z.name AS zone_name,
             d.name AS division_name,
             r.name AS region_name
      FROM "user_master" u
      INNER JOIN "role_master" ro ON ro.role_id = u.role_id
      LEFT JOIN "zone_master" z ON z.zone_id = u.zone_id
      LEFT JOIN "division_master" d ON d.division_id = u.division_id
      LEFT JOIN "region_master" r ON r.region_id = u.region_id
      WHERE ${conditions.join(' AND ')}
    `;
    const { rows } = await db.query(sql, params);
    if (!rows || rows.length === 0) return [];

    const userIds = rows.map(r => r.user_id);
    const uidPlaceholders = userIds.map((_, i) => `$${i + 1}`);
    const { rows: allMappings } = await db.query(
      `SELECT "user_id", "region_id" FROM "user_region_mapping" WHERE "user_id" IN (${uidPlaceholders.join(',')})`,
      userIds
    );

    const mappingsByUser = {};
    for (const m of allMappings || []) {
      if (!mappingsByUser[m.user_id]) mappingsByUser[m.user_id] = [];
      mappingsByUser[m.user_id].push(m.region_id);
    }

    const allRegionIds = [...new Set((allMappings || []).map(m => m.region_id).concat(rows.filter(r => r.region_id).map(r => r.region_id)))];
    const regionNameMap = {};
    if (allRegionIds.length > 0) {
      const rph = allRegionIds.map((_, i) => `$${i + 1}`);
      const { rows: regionData } = await db.query(
        `SELECT "region_id", "name" FROM "region_master" WHERE "region_id" IN (${rph.join(',')})`,
        allRegionIds
      );
      for (const r of regionData || []) regionNameMap[r.region_id] = r.name;
    }

    for (const row of rows) {
      const mapped = mappingsByUser[row.user_id] || [];
      if (mapped.length > 0) {
        row.region_ids = mapped.join(',');
        row.region_names = mapped.map(id => regionNameMap[id] || '').join(',');
      } else {
        row.region_ids = String(row.region_id || '');
        row.region_names = row.region_name || null;
      }
      row.role = row.role_name || null;
    }

    return rows;
  }

  async approveUserWithRoleChange(userId, approvalStatus, roleId) {
    const updateData = { updated_date: new Date() };
    if (approvalStatus !== undefined && approvalStatus !== null && approvalStatus !== '') {
      updateData.approval_status = approvalStatus;
    }
    if (roleId !== undefined && roleId !== null && roleId !== '') {
      updateData.role_id = roleId;
    }
    await db.update('user_master', updateData, { user_id: userId });
  }

  async isApproverAuthorized(currentUser, targetUser, currentUserRole) {
    const currentRoleId = currentUser.role_id;
    const targetRoleId = targetUser.role_id;
    const isTester = String(currentUser.email || '').trim().toLowerCase() === 'tester@example.com';

    // Must be managing a lower role (higher role_id = lower in hierarchy)
    if (targetRoleId <= currentRoleId) return false;

    // Tester login can approve any lower role system-wide
    if (isTester) return true;

    // Master (role_id=1) / Super Admin (role_id=2): same zone only
    if (currentRoleId <= 2) {
      if (!currentUser.zone_id) return false;
      return targetUser.zone_id === currentUser.zone_id;
    }

    // Admin / Division Admin (role_id=3): same zone
    if (currentRoleId === 3) {
      if (targetUser.zone_id !== currentUser.zone_id) return false;
      if (targetRoleId === 4) return true;
      // For roles 5,6: same division within zone
      const { rows: targetDivisions } = await db.query('SELECT "division_id" FROM "division_master" WHERE "zone_id" = $1', [currentUser.zone_id]);
      const zoneDivisionIds = targetDivisions.map(d => d.division_id);
      if (!zoneDivisionIds.includes(targetUser.division_id)) return false;
      if (targetRoleId === 5 || targetRoleId === 6) return true;
      const divPh = zoneDivisionIds.map((_, i) => `$${i + 1}`);
      const { rows: zoneRegions } = await db.query(`SELECT "region_id" FROM "region_master" WHERE "division_id" IN (${divPh.join(',')})`, zoneDivisionIds);
      const zoneRegionIds = zoneRegions.map(r => r.region_id);
      const targetRegions = await this._getUserRegionIds(targetUser.user_id);
      return targetRegions.some(r => zoneRegionIds.includes(r));
    }

    if (currentRoleId === 4) {
      if (targetUser.division_id !== currentUser.division_id) return false;
      if (targetRoleId === 5 || targetRoleId === 6) return true;
      const { rows: divRegions } = await db.query('SELECT "region_id" FROM "region_master" WHERE "division_id" = $1', [currentUser.division_id]);
      const divRegionIds = divRegions.map(r => r.region_id);
      const targetRegions = await this._getUserRegionIds(targetUser.user_id);
      return targetRegions.some(r => divRegionIds.includes(r));
    }

    if (currentRoleId === 5) {
      if (targetRoleId !== 7) return false;
      const { rows: divRegions } = await db.query('SELECT "region_id" FROM "region_master" WHERE "division_id" = $1', [currentUser.division_id]);
      const divRegionIds = divRegions.map(r => r.region_id);
      const targetRegions = await this._getUserRegionIds(targetUser.user_id);
      return targetRegions.some(r => divRegionIds.includes(r));
    }

    // Region Operator (6) and Train Operator (7) cannot approve anyone
    return false;
  }

  async _getUserRegionIds(userId) {
    const { rows: mappings } = await db.query('SELECT "region_id" FROM "user_region_mapping" WHERE "user_id" = $1', [userId]);
    if (mappings && mappings.length > 0) return mappings.map(m => m.region_id);
    const { rows } = await db.query('SELECT "region_id" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [userId]);
    return rows[0]?.region_id ? [rows[0].region_id] : [];
  }

  async findOne(criteria) {
    const key = Object.keys(criteria)[0];
    const value = criteria[key];
    const { rows } = await db.query(`
      SELECT u.*, z.name AS zone_name, d.name AS division_name, r.name AS region_name
      FROM "user_master" u
      LEFT JOIN "zone_master" z ON z.zone_id = u.zone_id
      LEFT JOIN "division_master" d ON d.division_id = u.division_id
      LEFT JOIN "region_master" r ON r.region_id = u.region_id
      WHERE u."${key}" = $1
      LIMIT 1
    `, [value]);
    const data = rows[0] || null;
    if (!data) return null;
    if (!data.region_name) {
      const { rows: mappings } = await db.query('SELECT "region_id" FROM "user_region_mapping" WHERE "user_id" = $1 LIMIT 1', [data.user_id]);
      if (mappings[0]) {
        const { rows: regs } = await db.query('SELECT "name" FROM "region_master" WHERE "region_id" = $1 LIMIT 1', [mappings[0].region_id]);
        if (regs[0]) data.region_name = regs[0].name;
      }
    }
    return data;
  }

  async update(userId, updateData) {
    const fields = {};
    Object.keys(updateData).forEach(key => {
      if (updateData[key] !== undefined) fields[key] = updateData[key];
    });
    if (Object.keys(fields).length === 0) return null;
    fields.updated_date = new Date();
    await db.update('user_master', fields, { user_id: userId });
    return true;
  }

  async getFullUserDetail(userId) {
    const [userRes, trainRes] = await Promise.all([
      db.query(`
        SELECT u.*, ro.name AS role_name, z.name AS zone_name, d.name AS division_name, r.name AS region_name
        FROM "user_master" u
        LEFT JOIN "role_master" ro ON ro.role_id = u.role_id
        LEFT JOIN "zone_master" z ON z.zone_id = u.zone_id
        LEFT JOIN "division_master" d ON d.division_id = u.division_id
        LEFT JOIN "region_master" r ON r.region_id = u.region_id
        WHERE u."user_id" = $1 LIMIT 1
      `, [userId]),
      db.query('SELECT "train_id" FROM "user_train_mapping" WHERE "user_id" = $1', [userId]),
    ]);
    const data = userRes.rows[0] || null;
    if (!data) return null;
    data.mapped_trains = (trainRes.rows || []).map(t => t.train_id).join(',');
    return data;
  }
}

module.exports = new UserModel();

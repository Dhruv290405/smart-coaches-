const db = require('../config/rdsDb');
const BaseModel = require('./base.model');

class MasterModel extends BaseModel {
  constructor(tableName) {
    super(tableName);
  }

  async getAllActive(filter = {}, orFilter = {}) {
    let where = ['"is_active" = 1'];
    let params = [];
    let idx = 1;

    for (const [key, value] of Object.entries(filter)) {
      where.push(`"${key}" = $${idx++}`);
      params.push(value);
    }

    if (Object.keys(orFilter).length > 0) {
      const orParts = Object.entries(orFilter).map(([key, value]) => {
        params.push(value);
        return `"${key}" = $${idx++}`;
      });
      where.push(`(${orParts.join(' OR ')})`);
    }

    const { rows } = await db.query(
      `SELECT * FROM "${this.tableName}" WHERE ${where.join(' AND ')} ORDER BY "name"`, params
    );
    return rows;
  }

  async getActiveCount(filter = {}) {
    let where = ['"is_active" = 1'];
    let params = [];
    let idx = 1;

    for (const [key, value] of Object.entries(filter)) {
      where.push(`"${key}" = $${idx++}`);
      params.push(value);
    }

    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS count FROM "${this.tableName}" WHERE ${where.join(' AND ')}`, params
    );
    return rows[0] ? rows[0].count : 0;
  }

  async toggleStatus(id) {
    const { rows } = await db.query(`SELECT "is_active" FROM "${this.tableName}" WHERE "id" = $1`, [id]);
    if (!rows[0]) throw new Error('Not found');

    await db.query(`UPDATE "${this.tableName}" SET "is_active" = $1 WHERE "id" = $2`, [rows[0].is_active === 1 ? 0 : 1, id]);
    return true;
  }
}

module.exports = {
  zoneModel: new MasterModel('zone_master'),
  divisionModel: new MasterModel('division_master'),
  regionModel: new MasterModel('region_master'),
  roleModel: new MasterModel('role_master')
};

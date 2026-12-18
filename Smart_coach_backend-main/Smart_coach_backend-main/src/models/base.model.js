const db = require('../config/rdsDb');

class BaseModel {
  constructor(tableName) {
    this.tableName = tableName;
    this.db = db;
  }

  async findOne(conditions) {
    try {
      const keys = Object.keys(conditions);
      const params = [];
      const where = keys.map(k => { params.push(conditions[k]); return `"${k}" = $${params.length}`; });
      const sql = `SELECT * FROM "${this.tableName}" WHERE ${where.join(' AND ')} LIMIT 1`;
      const { rows } = await db.query(sql, params);
      return rows[0] || null;
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async findAll(conditions = {}) {
    try {
      const keys = Object.keys(conditions);
      const params = [];
      let sql = `SELECT * FROM "${this.tableName}"`;
      if (keys.length > 0) {
        const where = keys.map(k => { params.push(conditions[k]); return `"${k}" = $${params.length}`; });
        sql += ` WHERE ${where.join(' AND ')}`;
      }
      const { rows } = await db.query(sql, params);
      return rows || [];
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async create(data) {
    try {
      const createdDateUTC = new Date();
      const finalData = { ...data, created_date: createdDateUTC };
      const cols = Object.keys(finalData);
      const params = cols.map(c => finalData[c]);
      const placeholders = cols.map((_, i) => `$${i + 1}`);
      const sql = `INSERT INTO "${this.tableName}" (${cols.map(c => `"${c}"`).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`;
      const { rows } = await db.query(sql, params);
      return rows[0] || { ...finalData };
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async update(id, data) {
    try {
      const cols = Object.keys(data);
      const params = [];
      const setParts = cols.map(c => { params.push(data[c]); return `"${c}" = $${params.length}`; });
      params.push(id);
      const sql = `UPDATE "${this.tableName}" SET ${setParts.join(', ')} WHERE "id" = $${params.length} RETURNING *`;
      const { rows } = await db.query(sql, params);
      return rows[0] || { id, ...data };
    } catch (error) {
      console.error(error);
      throw error;
    }
  }

  async delete(id) {
    try {
      await db.query(`DELETE FROM "${this.tableName}" WHERE "id" = $1`, [id]);
      return { id };
    } catch (error) {
      console.error(error);
      throw error;
    }
  }
}

module.exports = BaseModel;

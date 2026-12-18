const pool = require('./rdsPool');

const db = {
  query: (text, params) => pool.query(text, params),

  async select(table, { columns = '*', where = {}, whereIn = {}, whereIlike = {}, whereNot = {}, whereNotIn = {}, orConditions, orderBy, limit, single = false, maybeSingle = false } = {}) {
    const cols = Array.isArray(columns) ? columns.map(c => `"${c}"`).join(', ') : columns;
    let sql = `SELECT ${cols} FROM "${table}"`;
    const params = [];
    const conditions = [];

    for (const [col, val] of Object.entries(where)) {
      params.push(val);
      conditions.push(`"${col}" = $${params.length}`);
    }
    for (const [col, vals] of Object.entries(whereIn)) {
      if (vals.length === 0) {
        conditions.push('FALSE');
      } else {
        const placeholders = vals.map(v => { params.push(v); return `$${params.length}`; });
        conditions.push(`"${col}" IN (${placeholders.join(', ')})`);
      }
    }
    for (const [col, pattern] of Object.entries(whereIlike)) {
      params.push(pattern);
      conditions.push(`"${col}" ILIKE $${params.length}`);
    }
    for (const [col, val] of Object.entries(whereNot)) {
      params.push(val);
      conditions.push(`"${col}" != $${params.length}`);
    }
    for (const [col, vals] of Object.entries(whereNotIn)) {
      if (vals.length > 0) {
        const placeholders = vals.map(v => { params.push(v); return `$${params.length}`; });
        conditions.push(`"${col}" NOT IN (${placeholders.join(', ')})`);
      }
    }
    if (orConditions) {
      conditions.push(`(${orConditions})`);
    }
    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }
    if (orderBy) {
      const dir = orderBy.ascending === false ? 'DESC' : 'ASC';
      sql += ` ORDER BY "${orderBy.column}" ${dir}`;
    }
    if (limit) {
      sql += ` LIMIT ${parseInt(limit, 10)}`;
    }

    const result = await pool.query(sql, params);

    if (single) {
      if (result.rows.length === 0) return { data: null, error: { message: 'Row not found' } };
      return { data: result.rows[0], error: null };
    }
    if (maybeSingle) {
      return { data: result.rows[0] || null, error: null };
    }
    return { data: result.rows, error: null };
  },

  async insert(table, rows, { onConflict, returning = true } = {}) {
    const rowArr = Array.isArray(rows) ? rows : [rows];
    if (rowArr.length === 0) return { data: [], error: null };

    const cols = Object.keys(rowArr[0]);
    const colList = cols.map(c => `"${c}"`).join(', ');
    const allParams = [];
    const valueGroups = [];

    for (const row of rowArr) {
      const placeholders = cols.map(c => {
        allParams.push(row[c]);
        return `$${allParams.length}`;
      });
      valueGroups.push(`(${placeholders.join(', ')})`);
    }

    let sql = `INSERT INTO "${table}" (${colList}) VALUES ${valueGroups.join(', ')}`;
    if (onConflict) {
      sql += ` ON CONFLICT (${onConflict}) DO NOTHING`;
    }
    if (returning) {
      sql += ' RETURNING *';
    }

    const result = await pool.query(sql, allParams);
    return { data: result.rows, error: null };
  },

  async update(table, updates, where = {}) {
    const setCols = Object.keys(updates);
    const params = [];
    const setParts = setCols.map(c => {
      params.push(updates[c]);
      return `"${c}" = $${params.length}`;
    });

    let sql = `UPDATE "${table}" SET ${setParts.join(', ')}`;
    const conditions = [];
    for (const [col, val] of Object.entries(where)) {
      params.push(val);
      conditions.push(`"${col}" = $${params.length}`);
    }
    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }
    sql += ' RETURNING *';

    const result = await pool.query(sql, params);
    return { data: result.rows, error: null };
  },

  async upsert(table, rows, { onConflict } = {}) {
    const rowArr = Array.isArray(rows) ? rows : [rows];
    if (rowArr.length === 0) return { data: [], error: null };

    const cols = Object.keys(rowArr[0]);
    const colList = cols.map(c => `"${c}"`).join(', ');
    const allParams = [];
    const valueGroups = [];

    for (const row of rowArr) {
      const placeholders = cols.map(c => {
        allParams.push(row[c]);
        return `$${allParams.length}`;
      });
      valueGroups.push(`(${placeholders.join(', ')})`);
    }

    const conflictCols = onConflict.split(',').map(s => s.trim());
    const updateCols = cols.filter(c => !conflictCols.includes(c));
    const updateSet = updateCols.map(c => `"${c}" = EXCLUDED."${c}"`).join(', ');

    let sql = `INSERT INTO "${table}" (${colList}) VALUES ${valueGroups.join(', ')}`;
    sql += ` ON CONFLICT (${conflictCols.map(s => `"${s}"`).join(', ')})`;
    if (updateSet) {
      sql += ` DO UPDATE SET ${updateSet}`;
    } else {
      sql += ' DO NOTHING';
    }
    sql += ' RETURNING *';

    const result = await pool.query(sql, allParams);
    return { data: result.rows, error: null };
  },

  async delete(table, where = {}, whereIn = {}) {
    let sql = `DELETE FROM "${table}"`;
    const params = [];
    const conditions = [];

    for (const [col, val] of Object.entries(where)) {
      params.push(val);
      conditions.push(`"${col}" = $${params.length}`);
    }
    for (const [col, vals] of Object.entries(whereIn)) {
      if (vals.length === 0) {
        conditions.push('FALSE');
      } else {
        const placeholders = vals.map(v => { params.push(v); return `$${params.length}`; });
        conditions.push(`"${col}" IN (${placeholders.join(', ')})`);
      }
    }
    if (conditions.length > 0) {
      sql += ` WHERE ${conditions.join(' AND ')}`;
    }
    sql += ' RETURNING *';

    const result = await pool.query(sql, params);
    return { data: result.rows, error: null };
  },
};

module.exports = db;

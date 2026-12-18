const db = require('./rdsDb');

async function dualInsert(table, rows) {
  const rowArr = Array.isArray(rows) ? rows : [rows];
  if (rowArr.length === 0) return [];
  const { data } = await db.insert(table, rowArr);
  return data;
}

async function dualUpdate(table, matchCol, matchVal, updateData) {
  await db.update(table, updateData, { [matchCol]: matchVal });
}

async function dualUpsert(table, rows, onConflict) {
  const rowArr = Array.isArray(rows) ? rows : [rows];
  if (rowArr.length === 0) return;
  await db.upsert(table, rowArr, { onConflict });
}

module.exports = { dualInsert, dualUpdate, dualUpsert };

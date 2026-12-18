const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class RolesModel extends BaseModel {
  constructor() {
    super('role_master');
  }

  async getAllRoles() {
    const { rows } = await db.query('SELECT "role_id", "name" FROM "role_master" WHERE "is_active" = 1');
    return rows;
  }

  async getDefaultList(zoneId, divisionId, regionIds, trainIds) {
    let roleIdsToFetch = [];

    const isTrainIdsProvided = Array.isArray(trainIds) && trainIds.length > 0;
    const isSingleTrainId = isTrainIdsProvided && trainIds.length === 1 && trainIds[0] !== -1;
    const isMultipleTrainIdsOrMinusOne = isTrainIdsProvided && (trainIds.includes(-1) || trainIds.length > 1);
    const isRegionValid = Array.isArray(regionIds) && regionIds.length > 0 && !regionIds.includes(-1);
    const isMultipleRegions = Array.isArray(regionIds) && regionIds.length > 1;

    if (zoneId === -1 && divisionId === -1 && regionIds.includes(-1) && trainIds.includes(-1)) {
      roleIdsToFetch = [2];
    } else if (zoneId !== -1 && divisionId === -1 && regionIds.includes(-1) && trainIds.includes(-1)) {
      roleIdsToFetch = [3];
    } else if (zoneId !== -1 && divisionId !== -1 && regionIds.includes(-1) && trainIds.includes(-1)) {
      roleIdsToFetch = [4];
    } else if (zoneId !== -1 && divisionId !== -1 && isRegionValid) {
      if (isMultipleRegions) {
        roleIdsToFetch = [5, 6];
      } else if (!isTrainIdsProvided) {
        roleIdsToFetch = [5, 6];
      } else if (isSingleTrainId) {
        roleIdsToFetch = [7];
      } else if (isMultipleTrainIdsOrMinusOne) {
        roleIdsToFetch = [5, 6];
      }
    }

    console.log('Role IDs to fetch:', roleIdsToFetch);
    if (roleIdsToFetch.length === 0) return [];

    const ph = roleIdsToFetch.map((_, i) => `$${i + 1}`);
    const { rows } = await db.query(`SELECT * FROM "role_master" WHERE "role_id" IN (${ph.join(',')})`, roleIdsToFetch);
    return rows;
  }

  async getAllRolesExcludingSuperAdmin() {
    const { rows } = await db.query('SELECT "role_id", "name" FROM "role_master" WHERE "is_active" = 1 AND "role_id" != 1');
    return rows;
  }
}

module.exports = new RolesModel();

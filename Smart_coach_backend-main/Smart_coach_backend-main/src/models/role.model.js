const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class RoleModel extends BaseModel {
  constructor() {
    super('role_master');
  }

  async getRoleNameById(roleId) {
    const { rows } = await db.query('SELECT "name" FROM "role_master" WHERE "role_id" = $1 AND "is_active" = 1 LIMIT 1', [roleId]);
    return rows.length > 0 ? rows[0].name : null;
  }

  async getRoleIdByUser(userId) {
    const { rows } = await db.query('SELECT "role_id" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [userId]);
    return rows.length > 0 ? rows[0].role_id : null;
  }

  async getRoleIdByName(roleName) {
    const { rows } = await db.query('SELECT "role_id" FROM "role_master" WHERE "name" = $1 AND "is_active" = 1 LIMIT 1', [roleName]);
    return rows.length > 0 ? rows[0].role_id : null;
  }

  async getAllActiveRoles() {
    const { rows } = await db.query('SELECT "role_id", "name" FROM "role_master" WHERE "is_active" = true ORDER BY "name"');
    return rows;
  }

  async isEditorRestrictedRole(roleId) {
    const restrictedRoles = ['Region Operator', 'Train Operator'];
    const roleName = await this.getRoleNameById(roleId);
    return restrictedRoles.includes(roleName);
  }
}

module.exports = new RoleModel();

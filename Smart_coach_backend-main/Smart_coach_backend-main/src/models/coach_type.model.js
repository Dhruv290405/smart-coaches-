const BaseModel = require("./base.model");
const db = require('../config/rdsDb');

class Coach_typeModel extends BaseModel {
  constructor() {
    super("coach_type");
  }

  async getAllCoachType() {
    const { rows } = await db.query('SELECT * FROM "coach_type"');
    return rows;
  }
}

module.exports = new Coach_typeModel();

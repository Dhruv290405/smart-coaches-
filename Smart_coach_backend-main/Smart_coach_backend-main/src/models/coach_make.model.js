const BaseModel = require("./base.model");
const db = require('../config/rdsDb');

class Coach_makeModel extends BaseModel {
  constructor() {
    super("coach_make");
  }

  async getAllCoachMake() {
    const { rows } = await db.query('SELECT * FROM "coach_make" ORDER BY "name"');
    return rows;
  }
}

module.exports = new Coach_makeModel();

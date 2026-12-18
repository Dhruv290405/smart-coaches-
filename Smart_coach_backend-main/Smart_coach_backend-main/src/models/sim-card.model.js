const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class SimCardModel extends BaseModel {
  constructor() {
    super('sim_cards');
  }

  async getAll(filters = {}, page = 1, limit = 10) {
    const offset = (page - 1) * limit;

    // sim_cards table doesn't exist - dead code
    return [];
  }

  async getById(id) { return null; }
  async phoneNumberExists() { return false; }
  async iccidExists() { return false; }
  async imsiExists() { return false; }
  async masterModuleHasSim() { return false; }
}

module.exports = new SimCardModel();

const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class RegionsModel extends BaseModel {
    constructor() {
        super('region_master');
    }

    async getAllRegions() {
        const { rows } = await db.query('SELECT * FROM "region_master" WHERE "is_region" = 1 AND "region_id" != -1');
        return rows;
    }
}

module.exports = new RegionsModel();

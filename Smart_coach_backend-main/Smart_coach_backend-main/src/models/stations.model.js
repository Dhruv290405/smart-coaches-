const BaseModel = require('./base.model');
const db = require('../config/rdsDb');

class StationModel extends BaseModel {
    constructor() {
        super('stations');
    }

    async getAllStations() {
        const { rows } = await db.query('SELECT * FROM "stations" WHERE "is_station" = 1');
        return rows;
    }
}

module.exports = new StationModel();

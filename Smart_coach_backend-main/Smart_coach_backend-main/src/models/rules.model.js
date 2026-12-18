const db = require('../config/rdsDb');
const { toMySQLDatetime } = require('../middleware/datetime');
const BaseModel = require('./base.model');

class RulesModel extends BaseModel {
    constructor() {
        super('rule_master');
    }

    async createRule(data) {
        const created_at = toMySQLDatetime(new Date());

        const { data: ruleResult } = await db.insert('rule_master', {
            rule_name: data.rule_name,
            evaluation_frequency: data.evaluation_frequency,
            evaluation_unit: data.evaluation_unit,
            created_by: data.created_by,
            created_at: created_at,
            is_active: data.is_active
        });
        const ruleId = ruleResult[0].rule_id;

        if (data.device_ids.length > 0) {
            const deviceValues = data.device_ids.map(deviceId => ({
                rule_id: ruleId, device_id: deviceId, created_by: data.created_by, created_at: created_at
            }));
            await db.insert('rule_device_mapping', deviceValues);
        }

        if (data.sensor_type_ids.length > 0) {
            const sensorValues = data.sensor_type_ids.map(sensorId => ({
                rule_id: ruleId, sensor_type_id: sensorId, created_by: data.created_by, created_at: created_at
            }));
            await db.insert('rule_sensor_mapping', sensorValues);
        }

        for (const condition of data.conditions) {
            const { data: condResult } = await db.insert('rule_condition_master', {
                rule_id: ruleId,
                value_type_id: condition.value_type_id,
                value_format: condition.value_format,
                connector: condition.connector || 'NONE',
                si_unit_id: condition.si_unit_id || null,
                alert_type_id: condition.alert_type_id,
                alert_message_template: JSON.stringify(condition.alert_message_template),
                created_by: data.created_by,
                created_at: created_at
            });
            const conditionId = condResult[0].condition_id;

            const subValues = condition.sub_conditions.map(sc => ({
                condition_id: conditionId, operator: sc.operator, threshold_value: sc.threshold_value, sort_order: sc.sort_order || 1
            }));
            await db.insert('rule_sub_condition', subValues);
        }

        return ruleId;
    }

    async _fetchLookupMaps(condRows) {
        const valueTypeIds = [...new Set((condRows || []).map(c => c.value_type_id).filter(Boolean))];
        const unitIds = [...new Set((condRows || []).map(c => c.si_unit_id).filter(Boolean))];
        const alertTypeIds = [...new Set((condRows || []).map(c => c.alert_type_id).filter(Boolean))];

        const fetchIn = async (table, idCol, selectCols, ids) => {
            if (ids.length === 0) return [];
            const ph = ids.map((_, i) => `$${i + 1}`);
            const cols = selectCols.map(c => `"${c}"`).join(', ');
            const { rows } = await db.query(`SELECT ${cols} FROM "${table}" WHERE "${idCol}" IN (${ph.join(',')})`, ids);
            return rows || [];
        };

        const [vtRows, uRows, atRows] = await Promise.all([
            fetchIn('value_type_master', 'value_type_id', ['value_type_id', 'name'], valueTypeIds),
            fetchIn('unit_master', 'unit_id', ['unit_id', 'unit'], unitIds),
            fetchIn('alert_type_master', 'alert_type_id', ['alert_type_id', 'alert_type_name'], alertTypeIds),
        ]);

        const valueTypeMap = {};
        vtRows.forEach(v => { valueTypeMap[v.value_type_id] = v.name; });
        const unitMap = {};
        uRows.forEach(u => { unitMap[u.unit_id] = u; });
        const alertTypeMap = {};
        atRows.forEach(a => { alertTypeMap[a.alert_type_id] = a.alert_type_name; });

        return { valueTypeMap, unitMap, alertTypeMap };
    }

    async getRuleDetailsById(ruleId) {
        const { rows: rules } = await db.query('SELECT * FROM "rule_master" WHERE "rule_id" = $1', [ruleId]);
        const rule = rules[0] || null;
        if (!rule) return null;

        let created_by_user = null, updated_by_user = null;
        if (rule.created_by) {
            const { rows } = await db.query('SELECT "first_name" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [rule.created_by]);
            if (rows[0]) created_by_user = rows[0].first_name;
        }
        if (rule.updated_by) {
            const { rows } = await db.query('SELECT "first_name" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [rule.updated_by]);
            if (rows[0]) updated_by_user = rows[0].first_name;
        }

        const { rows: devMappings } = await db.query('SELECT "device_id" FROM "rule_device_mapping" WHERE "rule_id" = $1', [ruleId]);
        let deviceRows = [];
        if (devMappings && devMappings.length > 0) {
            const ids = devMappings.map(d => d.device_id);
            const ph = ids.map((_, i) => `$${i + 1}`);
            const { rows: devices } = await db.query(`SELECT "device_id", "device_unique_id", "full_name" FROM "device_master" WHERE "device_id" IN (${ph.join(',')})`, ids);
            deviceRows = (devices || []).map(d => ({ device_id: d.device_id, device_unique_id: d.device_unique_id, name: d.full_name }));
        }

        const { rows: sensMappings } = await db.query('SELECT "sensor_type_id" FROM "rule_sensor_mapping" WHERE "rule_id" = $1', [ruleId]);
        let sensorRows = [];
        if (sensMappings && sensMappings.length > 0) {
            const ids = sensMappings.map(s => s.sensor_type_id);
            const ph = ids.map((_, i) => `$${i + 1}`);
            const { rows: sensors } = await db.query(`SELECT "sensor_type_id", "name" FROM "sensor_master" WHERE "sensor_type_id" IN (${ph.join(',')})`, ids);
            sensorRows = sensors || [];
        }

        const { rows: condRows } = await db.query('SELECT * FROM "rule_condition_master" WHERE "rule_id" = $1', [ruleId]);
        const { valueTypeMap, unitMap, alertTypeMap } = await this._fetchLookupMaps(condRows);

        const conditionRows = (condRows || []).map(c => ({
            condition_id: c.condition_id, rule_id: c.rule_id, value_type_id: c.value_type_id, value_format: c.value_format,
            connector: c.connector, alert_message_template: c.alert_message_template,
            value_type: valueTypeMap[c.value_type_id] || null,
            unit_id: (unitMap[c.si_unit_id] || {}).unit_id || null,
            unit: (unitMap[c.si_unit_id] || {}).unit || null,
            alert_type_id: c.alert_type_id,
            alert_type: alertTypeMap[c.alert_type_id] || null
        }));

        const conditionIds = conditionRows.map(c => c.condition_id);
        let subMap = {};
        if (conditionIds.length > 0) {
            const ph = conditionIds.map((_, i) => `$${i + 1}`);
            const { rows: subRows } = await db.query(`SELECT * FROM "rule_sub_condition" WHERE "condition_id" IN (${ph.join(',')}) ORDER BY "sort_order"`, conditionIds);
            (subRows || []).forEach(sc => {
                if (!subMap[sc.condition_id]) subMap[sc.condition_id] = [];
                subMap[sc.condition_id].push({ operator: sc.operator, threshold_value: sc.threshold_value, sort_order: sc.sort_order });
            });
        }

        const conditions = conditionRows.map(c => ({
            condition_id: c.condition_id, value_type: c.value_type, value_type_id: c.value_type_id,
            value_format: c.value_format, connector: c.connector, unit_id: c.unit_id, unit: c.unit,
            alert_type_id: c.alert_type_id, alert_type: c.alert_type,
            alert_message_template: JSON.parse(c.alert_message_template),
            sub_conditions: subMap[c.condition_id] || []
        }));

        return {
            rule_id: rule.rule_id, rule_name: rule.rule_name,
            evaluation_frequency: rule.evaluation_frequency, evaluation_unit: rule.evaluation_unit,
            is_active: Boolean(rule.is_active),
            created_at: rule.created_at, updated_at: rule.updated_at,
            created_by: created_by_user, updated_by: updated_by_user,
            devices: deviceRows, sensor_types: sensorRows, conditions
        };
    }

    async getAllRules() {
        const { rows: rules } = await db.query('SELECT * FROM "rule_master" ORDER BY "created_at" DESC');
        const detailedRules = [];

        for (const rule of rules) {
            let created_by_user = null, updated_by_user = null;
            if (rule.created_by) {
                const { rows } = await db.query('SELECT "first_name" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [rule.created_by]);
                if (rows[0]) created_by_user = rows[0].first_name;
            }
            if (rule.updated_by) {
                const { rows } = await db.query('SELECT "first_name" FROM "user_master" WHERE "user_id" = $1 LIMIT 1', [rule.updated_by]);
                if (rows[0]) updated_by_user = rows[0].first_name;
            }

            const { rows: devMappings } = await db.query('SELECT "device_id" FROM "rule_device_mapping" WHERE "rule_id" = $1', [rule.rule_id]);
            let deviceRows = [];
            if (devMappings && devMappings.length > 0) {
                const ids = devMappings.map(d => d.device_id);
                const ph = ids.map((_, i) => `$${i + 1}`);
                const { rows: devices } = await db.query(`SELECT "device_id", "device_unique_id", "full_name" FROM "device_master" WHERE "device_id" IN (${ph.join(',')})`, ids);
                deviceRows = (devices || []).map(d => ({ device_id: d.device_id, device_unique_id: d.device_unique_id, name: d.full_name }));
            }

            const { rows: sensMappings } = await db.query('SELECT "sensor_type_id" FROM "rule_sensor_mapping" WHERE "rule_id" = $1', [rule.rule_id]);
            let sensorRows = [];
            if (sensMappings && sensMappings.length > 0) {
                const ids = sensMappings.map(s => s.sensor_type_id);
                const ph = ids.map((_, i) => `$${i + 1}`);
                const { rows: sensors } = await db.query(`SELECT "sensor_type_id", "name" FROM "sensor_master" WHERE "sensor_type_id" IN (${ph.join(',')})`, ids);
                sensorRows = sensors || [];
            }

            const { rows: condRows } = await db.query('SELECT * FROM "rule_condition_master" WHERE "rule_id" = $1', [rule.rule_id]);
            const { valueTypeMap, unitMap, alertTypeMap } = await this._fetchLookupMaps(condRows);

            const conditionRows = (condRows || []).map(c => ({
                condition_id: c.condition_id, rule_id: c.rule_id, value_type_id: c.value_type_id,
                value_format: c.value_format, connector: c.connector, alert_message_template: c.alert_message_template,
                value_type: valueTypeMap[c.value_type_id] || null,
                unit_id: (unitMap[c.si_unit_id] || {}).unit_id || null,
                unit: (unitMap[c.si_unit_id] || {}).unit || null,
                alert_type_id: c.alert_type_id, alert_type: alertTypeMap[c.alert_type_id] || null
            }));

            const conditionIds = conditionRows.map(c => c.condition_id);
            let subMap = {};
            if (conditionIds.length > 0) {
                const ph = conditionIds.map((_, i) => `$${i + 1}`);
                const { rows: subRows } = await db.query(`SELECT * FROM "rule_sub_condition" WHERE "condition_id" IN (${ph.join(',')}) ORDER BY "sort_order"`, conditionIds);
                (subRows || []).forEach(sc => {
                    if (!subMap[sc.condition_id]) subMap[sc.condition_id] = [];
                    subMap[sc.condition_id].push({
                        operator: sc.operator, threshold_value: sc.threshold_value, sort_order: sc.sort_order,
                        connector: conditionRows.find(c => c.condition_id === sc.condition_id)?.connector || 'NONE'
                    });
                });
            }

            const conditions = conditionRows.map(c => {
                const subConditions = subMap[c.condition_id] || [];
                const parts = subConditions.map(sc => {
                    const expr = `${c.value_type} ${sc.operator} ${parseFloat(sc.threshold_value)}`;
                    return sc.connector === 'NONE' ? expr : `${expr} ${sc.connector}`;
                });
                const expression = parts.join(' ').replace(/\s(AND|OR)\s?$/, '');

                return {
                    condition_id: c.condition_id, value_type: c.value_type, value_type_id: c.value_type_id,
                    value_format: c.value_format, connector: c.connector, unit: c.unit, unit_id: c.unit_id,
                    alert_type_id: c.alert_type_id, alert_type: c.alert_type,
                    alert_message_template: JSON.parse(c.alert_message_template),
                    condition_expression: `(${expression})`, sub_conditions: subConditions
                };
            });

            detailedRules.push({
                rule_id: rule.rule_id, rule_name: rule.rule_name,
                evaluation_frequency: rule.evaluation_frequency, evaluation_unit: rule.evaluation_unit,
                is_active: Boolean(rule.is_active),
                created_by: created_by_user, updated_by: updated_by_user,
                created_at: rule.created_at, updated_at: rule.updated_at,
                devices: deviceRows, sensor_types: sensorRows, conditions
            });
        }

        return detailedRules;
    }

    async updateRule(ruleId, data) {
        const updated_at = toMySQLDatetime(new Date());

        await db.update('rule_master', {
            rule_name: data.rule_name, evaluation_frequency: data.evaluation_frequency,
            evaluation_unit: data.evaluation_unit, updated_by: data.updated_by,
            updated_at: updated_at, is_active: data.is_active
        }, { rule_id: ruleId });

        await db.query('DELETE FROM "rule_device_mapping" WHERE "rule_id" = $1', [ruleId]);
        await db.query('DELETE FROM "rule_sensor_mapping" WHERE "rule_id" = $1', [ruleId]);

        if (data.device_ids.length > 0) {
            const deviceValues = data.device_ids.map(id => ({
                rule_id: ruleId, device_id: id, created_by: data.updated_by, updated_by: data.updated_by,
                updated_at: updated_at, created_at: updated_at
            }));
            await db.insert('rule_device_mapping', deviceValues);
        }

        if (data.sensor_type_ids.length > 0) {
            const sensorValues = data.sensor_type_ids.map(id => ({
                rule_id: ruleId, sensor_type_id: id, created_by: data.updated_by, updated_by: data.updated_by,
                updated_at: updated_at, created_at: updated_at
            }));
            await db.insert('rule_sensor_mapping', sensorValues);
        }

        const { rows: oldConditions } = await db.query('SELECT "condition_id" FROM "rule_condition_master" WHERE "rule_id" = $1', [ruleId]);
        const oldConditionIds = (oldConditions || []).map(c => c.condition_id);

        if (oldConditionIds.length > 0) {
            const ph = oldConditionIds.map((_, i) => `$${i + 1}`);
            await db.query(`DELETE FROM "rule_sub_condition" WHERE "condition_id" IN (${ph.join(',')})`, oldConditionIds);
        }
        await db.query('DELETE FROM "rule_condition_master" WHERE "rule_id" = $1', [ruleId]);

        for (const cond of data.conditions) {
            const { data: condRes } = await db.insert('rule_condition_master', {
                rule_id: ruleId, value_type_id: cond.value_type_id, value_format: cond.value_format,
                connector: cond.connector || 'NONE', si_unit_id: cond.si_unit_id || null,
                alert_type_id: cond.alert_type_id,
                alert_message_template: JSON.stringify(cond.alert_message_template),
                created_by: data.updated_by, updated_by: data.updated_by,
                created_at: updated_at, updated_at: updated_at
            });
            const condId = condRes[0].condition_id;

            const subValues = cond.sub_conditions.map(sc => ({
                condition_id: condId, operator: sc.operator, threshold_value: sc.threshold_value, sort_order: sc.sort_order || 1
            }));
            await db.insert('rule_sub_condition', subValues);
        }

        return ruleId;
    }

    async deleteRule(ruleId) {
        const { rows: condRows } = await db.query('SELECT "condition_id" FROM "rule_condition_master" WHERE "rule_id" = $1', [ruleId]);
        const conditionIds = (condRows || []).map(c => c.condition_id);

        if (conditionIds.length > 0) {
            const ph = conditionIds.map((_, i) => `$${i + 1}`);
            await db.query(`DELETE FROM "rule_sub_condition" WHERE "condition_id" IN (${ph.join(',')})`, conditionIds);
        }

        await db.query('DELETE FROM "rule_condition_master" WHERE "rule_id" = $1', [ruleId]);
        await db.query('DELETE FROM "rule_device_mapping" WHERE "rule_id" = $1', [ruleId]);
        await db.query('DELETE FROM "rule_sensor_mapping" WHERE "rule_id" = $1', [ruleId]);
        await db.query('DELETE FROM "rule_master" WHERE "rule_id" = $1', [ruleId]);
    }

    async getAllAlertTypes() {
        const { rows } = await db.query('SELECT "alert_type_id", "alert_type_name" FROM "alert_type_master" ORDER BY "alert_type_name"');
        return rows;
    }
}

module.exports = new RulesModel();

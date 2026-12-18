const db = require("../config/rdsDb");

const HardwareIssueModel = {
  async getDeviceMapping(deviceId) {
    const { rows } = await db.query('SELECT * FROM "device_compartment_mapping" WHERE "device_id" = $1 LIMIT 1', [deviceId]);
    return rows[0] || null;
  },

  async getOpenIssue(deviceId) {
    const { rows } = await db.query('SELECT * FROM "hardware_issues" WHERE "device_id" = $1 AND "status" = $2 ORDER BY "id" DESC LIMIT 1', [deviceId, 'open']);
    return rows[0] || null;
  },

  async recordIssue(deviceId, issueType) {
    const mapping = await this.getDeviceMapping(deviceId);
    if (!mapping) { const err = new Error("Unknown device_id, no compartment mapping found"); err.code = "UNKNOWN_DEVICE"; throw err; }
    const open = await this.getOpenIssue(deviceId);
    if (open) { const err = new Error("Compartment already has an open issue"); err.code = "OPEN_EXISTS"; err.existing = open; throw err; }
    const now = new Date().toISOString();
    const { data } = await db.insert("hardware_issues", {
      device_id: deviceId, train_no: mapping.train_no, coach_no: mapping.coach_no,
      compartment_no: mapping.compartment_no, issue_type: issueType, status: "open", opened_at: now, created_at: now,
    });
    return data[0];
  },

  async resetIssue(deviceId) {
    const open = await this.getOpenIssue(deviceId);
    if (!open) return null;
    const closedAt = new Date();
    const responseSeconds = Math.max(1, Math.round((closedAt.getTime() - new Date(open.opened_at).getTime()) / 1000));
    const { rows } = await db.query(
      'UPDATE "hardware_issues" SET "status" = $1, "closed_at" = $2, "response_seconds" = $3 WHERE "id" = $4 RETURNING *',
      ['closed', closedAt.toISOString(), responseSeconds, open.id]
    );
    return rows[0];
  },

  async getAll({ status, coachNo, trainNo, compartmentNo, deviceId, issueType, dateFrom, dateTo, limit = 200 } = {}) {
    const params = [];
    const conditions = [];
    if (status) { params.push(status); conditions.push(`"status" = $${params.length}`); }
    if (coachNo) { params.push(coachNo); conditions.push(`"coach_no" = $${params.length}`); }
    if (trainNo) { params.push(trainNo); conditions.push(`"train_no" = $${params.length}`); }
    if (compartmentNo) { params.push(compartmentNo); conditions.push(`"compartment_no" = $${params.length}`); }
    if (deviceId) { params.push(deviceId); conditions.push(`"device_id" = $${params.length}`); }
    if (issueType) { params.push(issueType); conditions.push(`"issue_type" = $${params.length}`); }
    if (dateFrom) { params.push(dateFrom); conditions.push(`"opened_at" >= $${params.length}`); }
    if (dateTo) { params.push(dateTo); conditions.push(`"opened_at" <= $${params.length}`); }
    let sql = 'SELECT * FROM "hardware_issues"';
    if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
    sql += ' ORDER BY "id" DESC';
    const { rows } = await db.query(sql, params);
    return rows || [];
  },

  async getReportSummary({ dateFrom, dateTo, trainNo, coachNo, compartmentNo, deviceId, issueType } = {}) {
    const params = [];
    const conditions = [];
    if (dateFrom) { params.push(dateFrom); conditions.push(`"opened_at" >= $${params.length}`); }
    if (dateTo) { params.push(dateTo); conditions.push(`"opened_at" <= $${params.length}`); }
    if (trainNo) { params.push(trainNo); conditions.push(`"train_no" = $${params.length}`); }
    if (coachNo) { params.push(coachNo); conditions.push(`"coach_no" = $${params.length}`); }
    if (compartmentNo) { params.push(compartmentNo); conditions.push(`"compartment_no" = $${params.length}`); }
    if (deviceId) { params.push(deviceId); conditions.push(`"device_id" = $${params.length}`); }
    if (issueType) { params.push(issueType); conditions.push(`"issue_type" = $${params.length}`); }
    let sql = 'SELECT * FROM "hardware_issues"';
    if (conditions.length) sql += ` WHERE ${conditions.join(' AND ')}`;
    sql += ' ORDER BY "opened_at" DESC';
    const { rows: data } = await db.query(sql, params);
    const rows = data || [];

    const totalCount = rows.length;
    const openCount = rows.filter(r => r.status === "open").length;
    const closedCount = rows.filter(r => r.status === "closed").length;

    const byType = {
      linen: { count: 0, responseSeconds: 0 },
      cleaning: { count: 0, responseSeconds: 0 },
    };
    const typeStats = {
      linen: { requested: 0, responded: 0, pending: 0, responseSeconds: 0 },
      cleaning: { requested: 0, responded: 0, pending: 0, responseSeconds: 0 },
    };
    const byDay = {};
    const peakHours = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      count: 0,
      resolved: 0,
      responseSeconds: 0,
      responseCount: 0,
    }));

    rows.forEach(r => {
      const type = r.issue_type || "unknown";
      if (!byType[type]) byType[type] = { count: 0, responseSeconds: 0 };
      byType[type].count++;

      if (typeStats[type]) {
        typeStats[type].requested++;
        if (r.status === "closed") {
          typeStats[type].responded++;
          if (r.response_seconds) typeStats[type].responseSeconds += r.response_seconds;
        } else {
          typeStats[type].pending++;
        }
      }

      if (r.opened_at) {
        const d = new Date(r.opened_at);
        const day = r.opened_at.slice(0, 10);
        if (!byDay[day]) byDay[day] = { date: day, linen: 0, cleaning: 0, total: 0 };
        byDay[day].total++;
        byDay[day][type] = (byDay[day][type] || 0) + 1;

        peakHours[d.getHours()].count++;
      }

      if (r.status === "closed" && r.closed_at) {
        const res = peakHours[new Date(r.closed_at).getHours()];
        res.resolved++;
        if (r.response_seconds) {
          res.responseSeconds += r.response_seconds;
          res.responseCount++;
        }
      }

      if (r.status === "closed" && r.response_seconds) {
        if (!byType[type].responseSeconds) byType[type].responseSeconds = 0;
        byType[type].responseSeconds += r.response_seconds;
      }
    });

    const resolvedPerHour = peakHours.map(h => ({
      hour: h.hour,
      resolved: h.resolved,
      avgResponseSeconds:
        h.responseCount > 0 ? Math.round(h.responseSeconds / h.responseCount) : null,
    }));

    const totalResponseSeconds = Object.values(byType).reduce(
      (sum, t) => sum + t.responseSeconds, 0
    );
    const totalClosed = closedCount;

    const avgResponseSeconds =
      totalClosed > 0 ? Math.round(totalResponseSeconds / totalClosed) : null;

    const shareByType = {};
    if (totalCount > 0) {
      shareByType.linen = Math.round(((byType.linen?.count || 0) / totalCount) * 100);
      shareByType.cleaning = Math.round(((byType.cleaning?.count || 0) / totalCount) * 100);
    }

    const typeBreakdown = {};
    Object.keys(typeStats).forEach((t) => {
      const s = typeStats[t];
      typeBreakdown[t] = {
        requested: s.requested,
        responded: s.responded,
        pending: s.pending,
        responseRate:
          s.requested > 0 ? Math.round((s.responded / s.requested) * 100) : 0,
        avgResponseSeconds:
          s.responded > 0 ? Math.round(s.responseSeconds / s.responded) : null,
      };
    });

    return {
      totalCount,
      openCount,
      closedCount,
      linenCount: byType.linen?.count || 0,
      cleaningCount: byType.cleaning?.count || 0,
      avgResponseSeconds,
      shareByType,
      typeStats: typeBreakdown,
      byDay: Object.values(byDay).sort((a, b) => a.date.localeCompare(b.date)),
      peakHours,
      resolvedPerHour,
      requests: rows.slice(0, 200),
    };
  },
};

module.exports = HardwareIssueModel;
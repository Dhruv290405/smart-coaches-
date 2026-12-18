const db = require('../config/rdsDb');

const NotificationModel = {
    getByUserId: async (userId, limit = 20, offset = 0) => {
        const { rows } = await db.query(
            'SELECT * FROM "user_notifications" WHERE "user_id" = $1 ORDER BY "created_at" DESC LIMIT $2 OFFSET $3',
            [userId, limit, offset]
        );
        return rows || [];
    },

    markAsRead: async (notificationId, userId) => {
        const { rows } = await db.query(
            'UPDATE "user_notifications" SET "is_read" = true WHERE "id" = $1 AND "user_id" = $2 RETURNING *',
            [notificationId, userId]
        );
        return rows;
    },

    deleteNotification: async (notificationId, userId) => {
        await db.query('DELETE FROM "user_notifications" WHERE "id" = $1 AND "user_id" = $2', [notificationId, userId]);
        return true;
    }
};

module.exports = NotificationModel;

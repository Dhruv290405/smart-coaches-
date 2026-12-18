const db = require('../config/rdsDb');

async function saveFcm({ user_id, fcm_token }) {
    await db.query('DELETE FROM "user_fcm_tokens" WHERE "fcm_token" = $1 AND "user_id" != $2', [fcm_token, user_id]);
    const { data } = await db.upsert('user_fcm_tokens', { user_id, fcm_token }, { onConflict: 'user_id,fcm_token' });
    console.log('Inserting FCM token:', { user_id, fcm_token });
    return { id: data?.[0]?.id, user_id, fcm_token };
}

async function deleteFcm({ user_id, fcm_token }) {
    await db.query('DELETE FROM "user_fcm_tokens" WHERE "user_id" = $1 AND "fcm_token" = $2', [user_id, fcm_token]);
}

module.exports = { saveFcm, deleteFcm };

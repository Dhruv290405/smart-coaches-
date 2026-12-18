const { Pool, types } = require('pg');
require('dotenv').config();

// Return BIGINT (OID 20) and NUMERIC/DECIMAL (OID 1700) as JS numbers to match Supabase/PostgREST
types.setTypeParser(20, (val) => (val === null ? null : parseInt(val, 10)));
types.setTypeParser(1700, (val) => (val === null ? null : parseFloat(val)));

const pool = new Pool({
  host: process.env.RDS_HOST,
  port: parseInt(process.env.RDS_PORT || '5432', 10),
  database: process.env.RDS_DATABASE || 'postgres',
  user: process.env.RDS_USER,
  password: process.env.RDS_PASSWORD,
  ssl: { rejectUnauthorized: false },
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

module.exports = pool;

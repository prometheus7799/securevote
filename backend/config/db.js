require('dotenv').config();
const { Pool } = require('pg');

// Connection settings come from the standard PG* environment variables
// (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE) — see backend/.env.example.
const pool = new Pool();

module.exports = pool;

// ============================================================
// Test harness
//
// Each test file gets its own throwaway PostgreSQL: PGlite, the
// real Postgres engine compiled to WebAssembly, held in memory
// and served on a free local port. The schema comes from the
// real init_db.js, and the real Express app and Socket.IO server
// run on another free port, so tests go through HTTP exactly as
// the React client does.
//
// Every setting the code reads is set when this file loads, so
// test files must require it before any app module (some modules
// read their settings at load time). dotenv never overrides a
// variable that is already set, so a developer's .env can never
// point the tests at a real database.
// ============================================================
const path = require('path');
const http = require('http');
const net = require('net');
const { execFile } = require('child_process');
const { promisify } = require('util');
const bcrypt = require('bcrypt');

const BACKEND = path.join(__dirname, '..');
const ADMIN_PASSWORD = 'admin-test-password';
const VOTER_PASSWORD = 'voter-test-password';
const ALLOWED_ORIGIN = 'http://localhost:3000';

Object.assign(process.env, {
    PGHOST: '127.0.0.1',
    PGPORT: '1',              // replaced by the PGlite port in startStack
    PGUSER: 'postgres',
    PGPASSWORD: 'postgres',
    PGDATABASE: 'postgres',
    JWT_SECRET: 'test-only-secret',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD_HASH: bcrypt.hashSync(ADMIN_PASSWORD, 4),
    ADMIN_PASSWORD: '',
    CORS_ORIGINS: ALLOWED_ORIGIN,
    DOTENV_CONFIG_QUIET: 'true',
});

const freePort = () => new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
        const { port } = s.address();
        s.close(() => resolve(port));
    });
});

async function startStack() {
    const { PGlite } = await import('@electric-sql/pglite');
    const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');

    const db = await PGlite.create();
    const pgPort = await freePort();
    const pgServer = new PGLiteSocketServer({ db, port: pgPort, host: '127.0.0.1' });
    await pgServer.start();

    process.env.PGPORT = String(pgPort);

    // The real schema script, in its own process (it ends its own pool)
    await promisify(execFile)(process.execPath, [path.join(BACKEND, 'init_db.js')], { env: process.env });

    const pool = require('../config/db');
    pool.options.max = 1;   // PGlite serves one connection at a time

    const { createApp } = require('../app');
    const { createRealtime } = require('../realtime');

    const app = createApp();
    const server = http.createServer(app);
    const io = createRealtime(server);
    app.set('io', io);
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;

    const stop = async () => {
        io.close();
        await new Promise(resolve => server.close(resolve));
        await pool.end();
        await pgServer.stop();
        await db.close();
    };

    return { base, pool, io, stop };
}

// One HTTP call; returns { status, body, headers }
const makeApi = (base) => async (method, url, { token, json, headers = {} } = {}) => {
    const h = { ...headers };
    if (token) h.Authorization = `Bearer ${token}`;
    let body;
    if (json !== undefined) {
        h['Content-Type'] = 'application/json';
        body = JSON.stringify(json);
    }
    const res = await fetch(base + url, { method, headers: h, body });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, body: data, headers: res.headers };
};

// Empties every table between tests and restarts the id counters
const resetDb = (pool) => pool.query(
    `TRUNCATE votes, candidates, elections, audit_log, upload_history, users RESTART IDENTITY CASCADE`
);

const PASSWORD_HASH = bcrypt.hashSync(VOTER_PASSWORD, 4);

const seedVoter = (pool, username, status = 'verified') => pool.query(
    `INSERT INTO users (username, password, verification_status, created_at)
     VALUES ($1, $2, $3, NOW())`,
    [username, PASSWORD_HASH, status]
);

// An election that is active now, with candidates; returns their ids
const seedActiveElection = async (pool, title = 'Class representative', names = ['Asha', 'Ravi']) => {
    const e = await pool.query(
        `INSERT INTO elections (title, start_time, end_time, status, created_at)
         VALUES ($1, NOW() - interval '1 hour', NOW() + interval '1 hour', 'active', NOW())
         RETURNING id`,
        [title]
    );
    const electionId = e.rows[0].id;
    const candidateIds = [];
    for (const name of names) {
        const c = await pool.query(
            `INSERT INTO candidates (name, election_id) VALUES ($1, $2) RETURNING id`,
            [name, electionId]
        );
        candidateIds.push(c.rows[0].id);
    }
    return { electionId, candidateIds };
};

const loginVoter = async (api, username) => {
    const r = await api('POST', '/api/auth/login', { json: { username, password: VOTER_PASSWORD } });
    if (r.status !== 200) throw new Error(`voter login failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.token;
};

const loginAdmin = async (api) => {
    const r = await api('POST', '/api/admin/login', { json: { username: 'admin', password: ADMIN_PASSWORD } });
    if (r.status !== 200) throw new Error(`admin login failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.token;
};

module.exports = {
    startStack, makeApi, resetDb, seedVoter, seedActiveElection, loginVoter, loginAdmin,
    ADMIN_PASSWORD, VOTER_PASSWORD, ALLOWED_ORIGIN,
};

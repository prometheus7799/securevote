const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const {
    startStack, makeApi, resetDb, seedVoter, loginVoter, ADMIN_PASSWORD,
} = require('./helpers');
const { createLoginLimiter } = require('../middleware/loginLimiter');

let stack, api;

before(async () => {
    stack = await startStack();
    api = makeApi(stack.base);
});
after(() => stack.stop());
beforeEach(() => resetDb(stack.pool));

test('voter login returns a token that opens voter routes', async () => {
    await seedVoter(stack.pool, 'asha');
    const token = await loginVoter(api, 'asha');
    const r = await api('GET', '/api/vote/check/asha', { token });
    assert.equal(r.status, 200);
});

test('wrong voter password is 401, not 400', async () => {
    await seedVoter(stack.pool, 'asha');
    const r = await api('POST', '/api/auth/login', { json: { username: 'asha', password: 'wrong' } });
    assert.equal(r.status, 401);
});

test('voting without a token is 401', async () => {
    const r = await api('POST', '/api/vote/cast', { json: { candidate_id: 1 } });
    assert.equal(r.status, 401);
});

test('a voter cannot read another voter\'s account', async () => {
    await seedVoter(stack.pool, 'asha');
    await seedVoter(stack.pool, 'ravi');
    const token = await loginVoter(api, 'asha');
    const r = await api('GET', '/api/vote/check/ravi', { token });
    assert.equal(r.status, 403);
});

test('a voter token cannot open admin routes', async () => {
    await seedVoter(stack.pool, 'asha');
    const token = await loginVoter(api, 'asha');
    const r = await api('GET', '/api/admin/audit-log', { token });
    assert.equal(r.status, 403);
});

test('admin login checks the bcrypt hash', async () => {
    const ok = await api('POST', '/api/admin/login', { json: { username: 'admin', password: ADMIN_PASSWORD } });
    assert.equal(ok.status, 200);
    assert.ok(ok.body.token);

    const bad = await api('POST', '/api/admin/login', { json: { username: 'admin', password: 'guess' } });
    assert.equal(bad.status, 401);

    const wrongUser = await api('POST', '/api/admin/login', { json: { username: 'root', password: ADMIN_PASSWORD } });
    assert.equal(wrongUser.status, 401);

    // a success clears this IP's failure count for 'admin', so the next test starts at zero
    assert.equal((await api('POST', '/api/admin/login', { json: { username: 'admin', password: ADMIN_PASSWORD } })).status, 200);
});

test('after 5 failed admin logins the 6th attempt is 429, even with the right password', async () => {
    const json = { username: 'admin', password: 'guess' };
    for (let i = 0; i < 5; i++) {
        const r = await api('POST', '/api/admin/login', { json });
        assert.equal(r.status, 401);
    }
    const blocked = await api('POST', '/api/admin/login', { json: { username: 'admin', password: ADMIN_PASSWORD } });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);

    // the voter login has its own limiter, and other usernames are not blocked
    await seedVoter(stack.pool, 'asha');
    assert.ok(await loginVoter(api, 'asha'));
});

// The limiter on its own, with a fake clock, so the window can pass instantly
test('the limiter forgets failures when the window ends, and a success clears them', async () => {
    let clock = 0;
    const app = express();
    app.use(express.json());
    app.post('/login', createLoginLimiter({ windowMs: 1000, maxFailures: 2, now: () => clock }),
        (req, res) => res.status(req.body.password === 'right' ? 200 : 401).json({}));
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const local = makeApi(`http://127.0.0.1:${server.address().port}`);
    const attempt = (password, username = 'u') => local('POST', '/login', { json: { username, password } });

    try {
        assert.equal((await attempt('x')).status, 401);
        assert.equal((await attempt('x')).status, 401);
        assert.equal((await attempt('right')).status, 429);     // locked
        assert.equal((await attempt('x', 'other')).status, 401); // other username unaffected

        clock = 1000;                                            // window over
        assert.equal((await attempt('x')).status, 401);
        assert.equal((await attempt('right')).status, 200);     // success clears the count
        assert.equal((await attempt('x')).status, 401);
        assert.equal((await attempt('x')).status, 401);
        assert.equal((await attempt('x')).status, 429);
    } finally {
        await new Promise(r => server.close(r));
    }
});

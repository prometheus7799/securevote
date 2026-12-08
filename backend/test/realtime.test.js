const { test, before, after, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const jwt = require('jsonwebtoken');

const {
    startStack, makeApi, resetDb, seedVoter, seedActiveElection, loginVoter, loginAdmin,
} = require('./helpers');
const { ADMIN_ROOM } = require('../realtime');

let stack, api;
const open = [];

before(async () => {
    stack = await startStack();
    api = makeApi(stack.base);
});
after(() => stack.stop());
beforeEach(() => resetDb(stack.pool));
afterEach(() => { while (open.length) open.pop().disconnect(); });

// Connects and resolves once the server has sent its first state sync
const client = (token) => new Promise((resolve, reject) => {
    const socket = connect(stack.base, { auth: token ? { token } : {}, transports: ['websocket'], forceNew: true });
    open.push(socket);
    socket.received = [];
    socket.onAny((event, data) => socket.received.push({ event, data }));
    socket.once('electionStateUpdate', () => resolve(socket));
    socket.once('connect_error', reject);
});

const settle = () => new Promise(r => setTimeout(r, 300));
const got = (socket, event) => socket.received.filter(m => m.event === event);

test('a status update reaches only the voter it is about', async () => {
    await seedVoter(stack.pool, 'asha', 'pending');
    await seedVoter(stack.pool, 'ravi', 'pending');
    const asha = await client(await loginVoter(api, 'asha'));
    const ravi = await client(await loginVoter(api, 'ravi'));
    const anonymous = await client();

    const r = await api('POST', '/api/admin/users/verify/asha', { token: await loginAdmin(api) });
    assert.equal(r.status, 200);
    await settle();

    assert.deepEqual(got(asha, 'userStatusUpdate').map(m => m.data), [{ verification_status: 'verified' }]);
    assert.equal(got(ravi, 'userStatusUpdate').length, 0);
    assert.equal(got(anonymous, 'userStatusUpdate').length, 0);
});

test('a forged token connects as anonymous and joins no room', async () => {
    await seedVoter(stack.pool, 'asha', 'pending');
    const forged = jwt.sign({ sub: 'asha', role: 'voter' }, 'not-the-server-secret');
    const socket = await client(forged);

    await api('POST', '/api/admin/users/verify/asha', { token: await loginAdmin(api) });
    await settle();

    assert.ok(socket.connected);
    assert.equal(got(socket, 'userStatusUpdate').length, 0);
});

test('only admin sockets are in the admins room', async () => {
    await seedVoter(stack.pool, 'asha');
    await client(await loginAdmin(api));
    await client(await loginVoter(api, 'asha'));
    await client();

    const admins = await stack.io.in(ADMIN_ROOM).fetchSockets();
    assert.equal(admins.length, 1);
});

test('live tallies still go to everyone, logged in or not', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    await seedVoter(stack.pool, 'asha');
    const token = await loginVoter(api, 'asha');
    const anonymous = await client();

    assert.equal((await api('POST', '/api/vote/cast', { token, json: { candidate_id: candidateIds[0] } })).status, 200);
    await settle();

    const updates = got(anonymous, 'voteUpdate');
    // one on connect, one after the vote
    assert.equal(updates.length, 2);
    const asha = updates[1].data.find(c => c.id === candidateIds[0]);
    assert.equal(Number(asha.votes), 1);
});

// The React client connects anonymously at page load, then sets its token
// after login and reconnects (socket.auth = {...}; disconnect().connect()).
test('a socket that logs in after connecting joins the voter room on reconnect', async () => {
    await seedVoter(stack.pool, 'asha', 'pending');
    const socket = await client();                       // page load: anonymous

    const token = await loginVoter(api, 'asha');
    socket.auth = { token };
    const synced = new Promise(r => socket.once('electionStateUpdate', r));
    socket.disconnect().connect();
    await synced;

    await api('POST', '/api/admin/users/verify/asha', { token: await loginAdmin(api) });
    await settle();
    assert.equal(got(socket, 'userStatusUpdate').length, 1);
});

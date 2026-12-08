// Run this file in India's time zone: the hash chain must verify whatever
// the server's zone is (the old TIMESTAMP column broke it outside UTC).
process.env.TZ = 'Asia/Kolkata';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
    startStack, makeApi, resetDb, seedVoter, seedActiveElection, loginVoter, loginAdmin,
} = require('./helpers');
const { computeVoteHash, HASH_VERSION } = require('../verify_tampering');

let stack, api;

before(async () => {
    stack = await startStack();
    api = makeApi(stack.base);
});
after(() => stack.stop());
beforeEach(() => resetDb(stack.pool));

const vote = (token, candidate_id) => api('POST', '/api/vote/cast', { token, json: { candidate_id } });

const integrity = async () => {
    const r = await api('GET', '/api/admin/integrity-check', { token: await loginAdmin(api) });
    assert.equal(r.status, 200);
    return r.body;
};

// Several voters, each logged in; returns their tokens in order
const voters = async (names, status = 'verified') => {
    const tokens = [];
    for (const name of names) {
        await seedVoter(stack.pool, name, status);
        tokens.push(await loginVoter(api, name));
    }
    return tokens;
};

test('the process really runs in IST for this file', () => {
    assert.equal(new Date().getTimezoneOffset(), -330);
});

test('a verified voter votes once; a second vote is 409', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const [asha] = await voters(['asha']);

    assert.equal((await vote(asha, candidateIds[0])).status, 200);
    assert.equal((await vote(asha, candidateIds[1])).status, 409);

    const rows = await stack.pool.query(`SELECT COUNT(*)::int AS n FROM votes`);
    assert.equal(rows.rows[0].n, 1);
});

test('an unverified voter cannot vote', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const [ravi] = await voters(['ravi'], 'pending');
    assert.equal((await vote(ravi, candidateIds[0])).status, 403);
});

test('a candidate from another election is rejected', async () => {
    const old = await seedActiveElection(stack.pool, 'Old election', ['X', 'Y']);
    await stack.pool.query(`UPDATE elections SET status = 'ended' WHERE id = $1`, [old.electionId]);
    await seedActiveElection(stack.pool, 'Current election', ['A', 'B']);
    const [asha] = await voters(['asha']);

    const r = await vote(asha, old.candidateIds[0]);
    assert.equal(r.status, 400);
});

test('the vote is taken from the token, not the request body', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const [asha] = await voters(['asha']);
    await seedVoter(stack.pool, 'ravi');

    await api('POST', '/api/vote/cast', { token: asha, json: { candidate_id: candidateIds[0], user_id: 'ravi' } });
    const rows = await stack.pool.query(`SELECT user_id FROM votes`);
    assert.deepEqual(rows.rows.map(r => r.user_id), ['asha']);
});

test('untouched votes verify as secure (in IST)', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const tokens = await voters(['a1', 'a2', 'a3']);
    for (const [i, t] of tokens.entries()) {
        assert.equal((await vote(t, candidateIds[i % 2])).status, 200);
    }
    const report = await integrity();
    assert.equal(report.overall_secure, true);
    assert.equal(report.total_votes, 3);
});

test('editing a stored vote is reported as DATA_TAMPER at that vote', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const tokens = await voters(['a1', 'a2', 'a3']);
    for (const t of tokens) await vote(t, candidateIds[0]);

    // someone with database access moves vote 2 to the other candidate
    await stack.pool.query(`UPDATE votes SET candidate_id = $1 WHERE id = 2`, [candidateIds[1]]);

    const report = await integrity();
    assert.equal(report.overall_secure, false);
    const bad = report.elections.find(e => !e.secure);
    assert.equal(bad.tampered_at.type, 'DATA_TAMPER');
    assert.equal(bad.tampered_at.vote_id, 2);
});

test('deleting a vote is reported as CHAIN_BREAK at the next vote', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const tokens = await voters(['a1', 'a2', 'a3']);
    for (const t of tokens) await vote(t, candidateIds[0]);

    await stack.pool.query(`DELETE FROM votes WHERE id = 2`);

    const bad = (await integrity()).elections.find(e => !e.secure);
    assert.equal(bad.tampered_at.type, 'CHAIN_BREAK');
    assert.equal(bad.tampered_at.vote_id, 3);
});

test('20 voters at once: all succeed and the chain does not fork', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const names = Array.from({ length: 20 }, (_, i) => `v${String(i).padStart(2, '0')}`);
    const tokens = await voters(names);

    const results = await Promise.all(tokens.map((t, i) => vote(t, candidateIds[i % 2])));
    assert.deepEqual(results.map(r => r.status), Array(20).fill(200));

    // a fork would show up as two votes with the same prev_hash
    const prev = await stack.pool.query(`SELECT COUNT(DISTINCT prev_hash)::int AS n, COUNT(*)::int AS total FROM votes`);
    assert.equal(prev.rows[0].n, 20);
    assert.equal(prev.rows[0].total, 20);
    assert.equal((await integrity()).overall_secure, true);
});

test('one voter sending 5 votes at once gets exactly one 200', async () => {
    const { candidateIds } = await seedActiveElection(stack.pool);
    const [asha] = await voters(['asha']);

    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => vote(asha, candidateIds[i % 2])));
    const statuses = results.map(r => r.status).sort();
    assert.deepEqual(statuses, [200, 409, 409, 409, 409]);
});

// Unit test of the hash formula itself
test('hash version 2 keeps field boundaries; version 1 did not', () => {
    const base = { election_id: 1, timestamp: '2026-12-08T10:00:00.000Z', prev_hash: '0' };
    const a = { ...base, user_id: 'ab', candidate_id: 12 };
    const b = { ...base, user_id: 'ab1', candidate_id: 2 };

    // version 1 concatenated "ab" + "12" and "ab1" + "2": the same string
    assert.equal(computeVoteHash({ ...a, hash_version: 1 }), computeVoteHash({ ...b, hash_version: 1 }));
    // version 2 hashes a JSON array, so the two votes differ
    assert.notEqual(
        computeVoteHash({ ...a, hash_version: HASH_VERSION }),
        computeVoteHash({ ...b, hash_version: HASH_VERSION })
    );
});

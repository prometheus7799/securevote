const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const {
    startStack, makeApi, resetDb, seedVoter, seedActiveElection, loginVoter, loginAdmin,
} = require('./helpers');

let stack, api;

before(async () => {
    stack = await startStack();
    api = makeApi(stack.base);
});
after(() => stack.stop());
beforeEach(() => resetDb(stack.pool));

// Votes inserted straight into the table at chosen times. The turnout
// query only reads election_id and timestamp, so the hashes are dummies.
const insertVotes = async (electionId, candidateId, times) => {
    for (const [i, t] of times.entries()) {
        await stack.pool.query(
            `INSERT INTO votes (user_id, candidate_id, prev_hash, hash, hash_version, timestamp, election_id)
             VALUES ($1, $2, 'p', 'h', 2, $3, $4)`,
            [`voter${i}`, candidateId, t, electionId]
        );
    }
};

test('votes per hour, a running total, and turnout against verified voters', async () => {
    const { electionId, candidateIds } = await seedActiveElection(stack.pool);
    for (let i = 0; i < 8; i++) await seedVoter(stack.pool, `voter${i}`);
    await seedVoter(stack.pool, 'not-yet', 'pending');          // not eligible

    await insertVotes(electionId, candidateIds[0], [
        '2026-12-08T10:05:00Z', '2026-12-08T10:40:00Z',           // 10:00 hour: 2
        '2026-12-08T11:10:00Z',                                  // 11:00 hour: 1
        '2026-12-08T13:00:00Z', '2026-12-08T13:30:00Z', '2026-12-08T13:59:59Z', // 13:00 hour: 3
    ]);

    const r = await api('GET', `/api/admin/election/turnout/${electionId}`, { token: await loginAdmin(api) });
    assert.equal(r.status, 200);
    assert.equal(r.body.eligible_voters, 8);
    assert.equal(r.body.total_votes, 6);
    assert.equal(r.body.turnout_percent, 75);
    assert.deepEqual(r.body.hours, [
        { hour: '2026-12-08T10:00:00.000Z', votes: 2, cumulative_votes: 2, cumulative_turnout_percent: 25 },
        { hour: '2026-12-08T11:00:00.000Z', votes: 1, cumulative_votes: 3, cumulative_turnout_percent: 37.5 },
        { hour: '2026-12-08T13:00:00.000Z', votes: 3, cumulative_votes: 6, cumulative_turnout_percent: 75 },
    ]);
});

test('other elections\' votes are not counted', async () => {
    const first = await seedActiveElection(stack.pool, 'First');
    const second = await seedActiveElection(stack.pool, 'Second');
    await insertVotes(first.electionId, first.candidateIds[0], ['2026-12-08T10:00:00Z']);
    await insertVotes(second.electionId, second.candidateIds[0], ['2026-12-08T10:00:00Z', '2026-12-08T10:30:00Z']);

    const r = await api('GET', `/api/admin/election/turnout/${first.electionId}`, { token: await loginAdmin(api) });
    assert.equal(r.body.total_votes, 1);
});

test('an election with no votes has an empty list, and no verified voters gives null turnout', async () => {
    const { electionId } = await seedActiveElection(stack.pool);
    const r = await api('GET', `/api/admin/election/turnout/${electionId}`, { token: await loginAdmin(api) });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.hours, []);
    assert.equal(r.body.total_votes, 0);
    assert.equal(r.body.turnout_percent, null);
});

test('bad ids, missing elections and non-admins are refused', async () => {
    const admin = await loginAdmin(api);
    assert.equal((await api('GET', '/api/admin/election/turnout/abc', { token: admin })).status, 400);
    assert.equal((await api('GET', '/api/admin/election/turnout/999', { token: admin })).status, 404);
    assert.equal((await api('GET', '/api/admin/election/turnout/1')).status, 401);

    await seedVoter(stack.pool, 'asha');
    const voter = await loginVoter(api, 'asha');
    assert.equal((await api('GET', '/api/admin/election/turnout/1', { token: voter })).status, 403);
});

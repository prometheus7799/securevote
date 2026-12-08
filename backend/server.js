require('dotenv').config();

const http = require('http');
const cron = require('node-cron');

const pool = require('./config/db');
const { createApp } = require('./app');
const { createRealtime } = require('./realtime');

const app = createApp();
const server = http.createServer(app);

// Socket.IO: public broadcasts plus per-user rooms (see realtime.js)
const io = createRealtime(server);

// ============================================================
// Make io accessible in all controllers
// ============================================================
app.set("io", io);

// ============================================================
// ELECTION AUTO-SCHEDULER — Fix 2 + Fix 3
// node-cron runs every 30 seconds
// Automatically starts upcoming elections when start_time arrives
// Automatically ends active elections when end_time passes
// Computes winner and broadcasts via Socket.io
// Admin no longer needs to manually start elections
// ============================================================
const runElectionScheduler = async () => {
    try {
        const now = new Date();

        // ── Auto-Start: upcoming elections whose start_time has passed ──
        const toStart = await pool.query(
            `SELECT * FROM elections
             WHERE status = 'upcoming'
             AND start_time <= $1`,
            [now]
        );

        for (const election of toStart.rows) {
            await pool.query(
                `UPDATE elections SET status = 'active' WHERE id = $1`,
                [election.id]
            );

            console.log(`[Scheduler] Election started: "${election.title}" (ID: ${election.id})`);

            io.emit('electionStateUpdate', {
                status: 'active',
                election_id: election.id,
                title: election.title,
                start_time: election.start_time,
                end_time: election.end_time
            });

            // Also emit candidates so frontend ballot populates immediately
            const candidateResult = await pool.query(
                `SELECT c.id, c.name, c.party, c.platform, COUNT(v.id) AS votes
                 FROM candidates c
                 LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
                 WHERE c.election_id = $1
                 GROUP BY c.id, c.name, c.party, c.platform
                 ORDER BY c.id ASC`,
                [election.id]
            );
            io.emit('voteUpdate', candidateResult.rows);
        }

        // ── Auto-End: active elections whose end_time has passed ──
        const toEnd = await pool.query(
            `SELECT * FROM elections
             WHERE status = 'active'
             AND end_time <= $1`,
            [now]
        );

        for (const election of toEnd.rows) {
            // Compute winner
            const voteResult = await pool.query(
                `SELECT c.id, c.name, c.party, COUNT(v.id) AS votes
                 FROM candidates c
                 LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
                 WHERE c.election_id = $1
                 GROUP BY c.id, c.name, c.party
                 ORDER BY votes DESC`,
                [election.id]
            );

            const results = voteResult.rows;
            const topVotes = parseInt(results[0]?.votes || 0);
            const isTie = results.filter(
                r => parseInt(r.votes) === topVotes
            ).length > 1;
            const winner = (!isTie && results.length > 0) ? results[0] : null;

            await pool.query(
                `UPDATE elections
                 SET status = 'ended', winner_candidate_id = $1
                 WHERE id = $2`,
                [winner ? winner.id : null, election.id]
            );

            console.log(`[Scheduler] Election ended: "${election.title}" (ID: ${election.id}). Winner: ${winner ? winner.name : 'Tie'}`);

            io.emit('electionEnded', {
                election_id: election.id,
                is_tie: isTie,
                winner: winner ? {
                    id: winner.id,
                    name: winner.name,
                    party: winner.party,
                    votes: parseInt(winner.votes)
                } : null,
                results: results.map(r => ({
                    id: r.id,
                    name: r.name,
                    party: r.party,
                    votes: parseInt(r.votes)
                })),
                total_votes: results.reduce(
                    (sum, r) => sum + parseInt(r.votes), 0
                )
            });
        }

    } catch (err) {
        console.error('[Scheduler] Error:', err.message);
    }
};

// Run every 30 seconds
cron.schedule('*/30 * * * * *', runElectionScheduler);

// Also run once immediately on server start
// to catch any elections that should have started/ended
// while the server was down
runElectionScheduler();

// ============================================================
// START SERVER
// ============================================================
const PORT = process.env.PORT || 5000;

server.listen(PORT, () => {
    console.log(`Server running on port ${PORT}`);
});

// Check the database once at start-up. pool.query returns its client to
// the pool; the old pool.connect() here kept one client checked out forever.
pool.query('SELECT 1')
    .then(() => console.log("PostgreSQL Connected."))
    .catch(err => console.error("PostgreSQL Connection Error:", err));

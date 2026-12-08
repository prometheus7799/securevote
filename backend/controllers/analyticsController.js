const pool = require('../config/db');

// ============================================================
// Turnout analytics
// GET /api/admin/election/turnout/:id   (admin token)
//
// Votes per hour for one election, with a running total and the
// running turnout as a share of verified voters.
//
// - date_trunc('hour', ...) puts each vote in its hour bucket.
// - COUNT(*) with GROUP BY gives the votes in each hour.
// - SUM(COUNT(*)) OVER (ORDER BY hour) is a window function: for
//   each hour it adds up the counts of that hour and every
//   earlier one, without collapsing the rows the way a second
//   GROUP BY would.
//
// Hours are in UTC (votes.timestamp is TIMESTAMPTZ); the client
// shows them in local time. Hours with no votes are not listed;
// generate_series could fill them in if a chart needs them.
// The turnout share uses the number of verified voters now, not
// at the time of each vote.
// ============================================================
exports.getTurnout = async (req, res) => {
    const electionId = Number(req.params.id);

    if (!Number.isInteger(electionId) || electionId <= 0) {
        return res.status(400).json({ message: "Election id must be a positive integer." });
    }

    try {
        const election = await pool.query(
            'SELECT id, title, status FROM elections WHERE id = $1',
            [electionId]
        );

        if (election.rows.length === 0) {
            return res.status(404).json({ message: "Election not found." });
        }

        const eligible = await pool.query(
            `SELECT COUNT(*)::int AS n FROM users WHERE verification_status = 'verified'`
        );
        const eligibleVoters = eligible.rows[0].n;

        const hourly = await pool.query(
            `SELECT date_trunc('hour', v."timestamp")                    AS hour,
                    COUNT(*)::int                                        AS votes,
                    SUM(COUNT(*)) OVER (ORDER BY date_trunc('hour', v."timestamp"))::int
                                                                         AS cumulative_votes
             FROM votes v
             WHERE v.election_id = $1
             GROUP BY date_trunc('hour', v."timestamp")
             ORDER BY hour`,
            [electionId]
        );

        const share = (n) => eligibleVoters > 0 ? Math.round((n / eligibleVoters) * 1000) / 10 : null;

        const hours = hourly.rows.map(row => ({
            hour: new Date(row.hour).toISOString(),
            votes: row.votes,
            cumulative_votes: row.cumulative_votes,
            cumulative_turnout_percent: share(row.cumulative_votes)
        }));

        const totalVotes = hours.length ? hours[hours.length - 1].cumulative_votes : 0;

        res.json({
            election_id: electionId,
            title: election.rows[0].title,
            status: election.rows[0].status,
            eligible_voters: eligibleVoters,
            total_votes: totalVotes,
            turnout_percent: share(totalVotes),
            hours
        });

    } catch (err) {
        console.error("Turnout Error:", err.message);
        res.status(500).json({ message: "Could not compute turnout." });
    }
};

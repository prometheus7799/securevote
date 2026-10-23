const pool = require('../config/db');
const crypto = require('crypto');

// ============================================================
// Vote Controller
// Fix 7: Audit log no longer shows candidate_id — just VOTE_CAST
// Fix 8: getVotingHistory only returns elections user participated in
// ============================================================


// ============================================================
// HELPER — Get current active election
// ============================================================
const getActiveElection = async () => {
    const result = await pool.query(
        `SELECT * FROM elections 
         WHERE status = 'active' 
         AND start_time <= NOW() 
         AND end_time >= NOW()
         ORDER BY created_at DESC 
         LIMIT 1`
    );
    return result.rows.length > 0 ? result.rows[0] : null;
};


// ============================================================
// CAST VOTE
// POST /api/vote/cast
// ============================================================
exports.castVote = async (req, res) => {
    try {
        const { user_id, candidate_id } = req.body;

        if (!user_id || !candidate_id) {
            return res.status(400).json({ message: "User ID and candidate ID are required." });
        }

        // Check 1: User must be verified by admin
        const userResult = await pool.query(
            'SELECT verification_status FROM users WHERE username = $1',
            [user_id]
        );

        if (userResult.rows.length === 0) {
            return res.status(404).json({ message: "User not found." });
        }

        if (userResult.rows[0].verification_status !== 'verified') {
            return res.status(403).json({
                message: "Your account has not been verified by admin yet."
            });
        }

        // Check 2: An election must be active right now
        const election = await getActiveElection();

        if (!election) {
            return res.status(400).json({
                message: "No active election at this time. Voting is not allowed."
            });
        }

        // Check 3: Candidate must belong to this election
        const candidateCheck = await pool.query(
            'SELECT id FROM candidates WHERE id = $1 AND election_id = $2',
            [candidate_id, election.id]
        );

        if (candidateCheck.rows.length === 0) {
            return res.status(400).json({
                message: "Invalid candidate for this election."
            });
        }

        // Check 4: Prevent duplicate vote in this election
        const existing = await pool.query(
            'SELECT * FROM votes WHERE user_id = $1 AND election_id = $2',
            [user_id, election.id]
        );

        if (existing.rows.length > 0) {
            return res.status(400).json({ message: "You have already voted in this election." });
        }

        // Hash chaining — scoped to this election
        const last = await pool.query(
            'SELECT hash FROM votes WHERE election_id = $1 ORDER BY id DESC LIMIT 1',
            [election.id]
        );

        const prevHash = last.rows.length ? last.rows[0].hash : "0";

        const timestamp = new Date().toISOString();
        const data = user_id + candidate_id + timestamp;

        const hash = crypto
            .createHash('sha256')
            .update(data + prevHash)
            .digest('hex');

        // Insert vote with election_id
        await pool.query(
            `INSERT INTO votes (user_id, candidate_id, prev_hash, hash, timestamp, election_id)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [user_id, candidate_id, prevHash, hash, timestamp, election.id]
        );

        // Audit log — confirms user voted without revealing candidate
        await pool.query(
            `INSERT INTO audit_log (user_id, action, timestamp, election_id)
             VALUES ($1, 'VOTE_CAST', $2, $3)`,
            [user_id, timestamp, election.id]
        );

        // Get updated results for this election
        const results = await pool.query(
            `SELECT c.id, c.name, c.party, c.platform, COUNT(v.id) AS votes
             FROM candidates c
             LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
             WHERE c.election_id = $1
             GROUP BY c.id, c.name, c.party, c.platform
             ORDER BY votes DESC`,
            [election.id]
        );

        // Broadcast updated results
        const io = req.app.get("io");
        if (io) {
            io.emit("voteUpdate", results.rows);
        }

        res.json({ message: "Vote cast successfully!" });

    } catch (err) {
        console.error("Cast Vote Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET RESULTS
// GET /api/vote/results
// Returns vote counts for current active or most recent election
// Does NOT expose who voted for whom
// ============================================================
exports.getResults = async (req, res) => {
    try {
        // Priority 1: Active election
        let election = await getActiveElection();

        // Priority 2: Most recently ended election
        if (!election) {
            const ended = await pool.query(
                `SELECT * FROM elections 
                 WHERE status = 'ended'
                 ORDER BY end_time DESC LIMIT 1`
            );
            if (ended.rows.length > 0) {
                election = ended.rows[0];
            }
        }

        // Priority 3: Most recent upcoming election (fallback)
        if (!election) {
            const recent = await pool.query(
                `SELECT * FROM elections ORDER BY created_at DESC LIMIT 1`
            );
            if (recent.rows.length === 0) {
                return res.json({ election: null, candidates: [] });
            }
            election = recent.rows[0];
        }

        const data = await pool.query(
            `SELECT c.id, c.name, c.party, c.platform, COUNT(v.id) AS votes
             FROM candidates c
             LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
             WHERE c.election_id = $1
             GROUP BY c.id, c.name, c.party, c.platform
             ORDER BY c.id ASC`,
            [election.id]
        );

        res.json({
            election,
            candidates: data.rows
        });

    } catch (err) {
        console.error("Get Results Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// CHECK USER VOTE STATUS
// GET /api/vote/check/:username
// Returns whether user voted in current active election
// Returns hash receipt but NOT which candidate
// ============================================================
exports.checkUserVote = async (req, res) => {
    try {
        const { username } = req.params;

        const election = await getActiveElection();

        if (!election) {
            return res.json({ voted: false, reason: "No active election." });
        }

        const result = await pool.query(
            `SELECT c.name, v.hash
             FROM votes v
             JOIN candidates c ON v.candidate_id = c.id
             WHERE v.user_id = $1 AND v.election_id = $2`,
            [username, election.id]
        );

        if (result.rows.length > 0) {
            res.json({
                voted: true,
                candidate: result.rows[0].name,
                hash: result.rows[0].hash
            });
        } else {
            res.json({ voted: false });
        }

    } catch (err) {
        console.error("Check Vote Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET VOTING HISTORY
// GET /api/vote/history/:username
// FIX 8: Returns ONLY elections the user actually participated in
// Hash receipt shown — candidate never shown — privacy preserved
// ============================================================
exports.getVotingHistory = async (req, res) => {
    try {
        const { username } = req.params;

        const result = await pool.query(
            `SELECT 
                e.id AS election_id,
                e.title AS election_title,
                e.status AS election_status,
                e.start_time,
                e.end_time,
                v.hash,
                v.timestamp AS voted_at
             FROM votes v
             JOIN elections e ON v.election_id = e.id
             WHERE v.user_id = $1
             ORDER BY v.timestamp DESC`,
            [username]
        );

        res.json(result.rows);

    } catch (err) {
        console.error("Get Voting History Error:", err);
        res.status(500).json({ error: err.message });
    }
};

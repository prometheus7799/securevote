const pool = require('../config/db');
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const { JWT_SECRET } = require('../middleware/authMiddleware');
const { voterRoom } = require('../realtime');
const jwt = require('jsonwebtoken');
const path = require('path');
const fs = require('fs');

// ============================================================
// Admin Controller — MVC Pattern
// All admin business logic lives here.
// adminRoutes.js only maps endpoints to these functions.
// ============================================================

// ============================================================
// Admin credentials come from the environment.
//
// ADMIN_PASSWORD_HASH is a bcrypt hash of the password, made with
// `npm run hash-password -- <password>`, so the server never
// stores or compares the password itself.
//
// Older setups only have ADMIN_PASSWORD (plaintext). It still
// works: it is hashed once at start-up, so login uses the same
// bcrypt check, and a warning asks for the hash instead.
// ============================================================
const ADMIN_USERNAME = process.env.ADMIN_USERNAME;

let adminPasswordHash = process.env.ADMIN_PASSWORD_HASH || null;
if (!adminPasswordHash && process.env.ADMIN_PASSWORD) {
    adminPasswordHash = bcrypt.hashSync(process.env.ADMIN_PASSWORD, 10);
    console.warn("[admin] ADMIN_PASSWORD is plaintext; set ADMIN_PASSWORD_HASH instead (npm run hash-password).");
}


// ============================================================
// ADMIN LOGIN
// POST /api/admin/login
// ============================================================
exports.adminLogin = async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ message: "Username and password are required." });
    }

    if (!ADMIN_USERNAME || !adminPasswordHash) {
        return res.status(503).json({ message: "Admin login is not configured on this server." });
    }

    // bcrypt.compare runs even when the username is wrong, so the
    // response time does not reveal whether the username exists.
    const passwordOk = await bcrypt.compare(String(password), adminPasswordHash);
    if (username !== ADMIN_USERNAME || !passwordOk) {
        return res.status(401).json({ message: "Invalid admin credentials." });
    }

    // Generate JWT with admin role
    const token = jwt.sign(
        { username, role: 'admin' },
        JWT_SECRET,
        { expiresIn: '8h' }
    );

    res.json({
        message: "Admin login successful.",
        token,
        username
    });
};


// ============================================================
// CREATE ELECTION
// POST /api/admin/election/create
// Creates a new election with candidates
// ============================================================
exports.createElection = async (req, res) => {
    const { title, start_time, end_time, candidates } = req.body;

    if (!title || !start_time || !end_time || !candidates || candidates.length < 2) {
        return res.status(400).json({
            message: "Title, start time, end time, and at least 2 candidates are required."
        });
    }

    if (new Date(start_time) >= new Date(end_time)) {
        return res.status(400).json({
            message: "End time must be after start time."
        });
    }

    // Check if there is already an active election
    const activeCheck = await pool.query(
        "SELECT id FROM elections WHERE status = 'active'",
    );
    if (activeCheck.rows.length > 0) {
        return res.status(400).json({
            message: "An election is already active. End it before creating a new one."
        });
    }

    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Determine status based on start time
        const now = new Date();
        const status = new Date(start_time) <= now ? 'active' : 'upcoming';

        // Insert election
        const electionResult = await client.query(
            `INSERT INTO elections (title, start_time, end_time, status, created_at)
             VALUES ($1, $2, $3, $4, NOW())
             RETURNING *`,
            [title, start_time, end_time, status]
        );

        const election = electionResult.rows[0];

        // Insert candidates for this election
        for (const candidate of candidates) {
            if (!candidate.name) continue;
            await client.query(
                `INSERT INTO candidates (name, party, platform, election_id)
                 VALUES ($1, $2, $3, $4)`,
                [
                    candidate.name,
                    candidate.party || null,
                    candidate.platform || null,
                    election.id
                ]
            );
        }

        await client.query('COMMIT');

        // Broadcast election state to all connected users via Socket.io
        const io = req.app.get('io');
        if (io) {
            io.emit('electionStateUpdate', {
                status: election.status,
                election_id: election.id,
                title: election.title,
                start_time: election.start_time,
                end_time: election.end_time
            });
        }

        res.json({
            message: "Election created successfully.",
            election
        });

    } catch (err) {
        await client.query('ROLLBACK');
        console.error("Create Election Error:", err);
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
};


// NOTE: startElection removed — Fix 3
// Elections now start automatically via node-cron scheduler in server.js
// when start_time is reached. Admin only needs to create the election
// with start/end datetime. Emergency end is still available.


// ============================================================
// END ELECTION
// POST /api/admin/election/end/:id
// Ends an active election and computes winner
// ============================================================
exports.endElection = async (req, res) => {
    const { id } = req.params;

    try {
        // Compute winner for this election
        const voteResult = await pool.query(
            `SELECT c.id, c.name, c.party, COUNT(v.id) AS votes
             FROM candidates c
             LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
             WHERE c.election_id = $1
             GROUP BY c.id, c.name, c.party
             ORDER BY votes DESC`,
            [id]
        );

        if (voteResult.rows.length === 0) {
            return res.status(400).json({ message: "No candidates found for this election." });
        }

        const results = voteResult.rows;
        const topVotes = parseInt(results[0].votes);
        const isTie = results.filter(r => parseInt(r.votes) === topVotes).length > 1;
        const winner = isTie ? null : results[0];

        // Update election status and winner
        const updated = await pool.query(
            `UPDATE elections
             SET status = 'ended', end_time = NOW(), winner_candidate_id = $1
             WHERE id = $2 AND status = 'active'
             RETURNING *`,
            [winner ? winner.id : null, id]
        );

        if (updated.rows.length === 0) {
            return res.status(400).json({
                message: "Election not found or not currently active."
            });
        }

        // Broadcast election ended event to all users
        const io = req.app.get('io');
        if (io) {
            // Emit electionEnded for winner screen
            io.emit('electionEnded', {
                election_id: id,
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
                total_votes: results.reduce((sum, r) => sum + parseInt(r.votes), 0)
            });

            // Also emit electionStateUpdate so frontend election
            // status is synced — prevents any stale active state
            io.emit('electionStateUpdate', {
                status: 'ended',
                election_id: id,
                title: updated.rows[0].title,
                start_time: updated.rows[0].start_time,
                end_time: updated.rows[0].end_time
            });
        }

        res.json({
            message: "Election ended successfully.",
            is_tie: isTie,
            winner,
            results
        });

    } catch (err) {
        console.error("End Election Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET CURRENT ELECTION STATE
// GET /api/admin/election/current
// Returns current or most recent election with candidates
// ============================================================
exports.getCurrentElection = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT * FROM elections 
             ORDER BY created_at DESC 
             LIMIT 1`
        );

        if (result.rows.length === 0) {
            return res.json({ election: null });
        }

        const election = result.rows[0];

        // Get candidates for this election
        const candidates = await pool.query(
            `SELECT id, name, party, platform FROM candidates WHERE election_id = $1`,
            [election.id]
        );

        // Get winner details if election ended
        let winner = null;
        if (election.winner_candidate_id) {
            const winnerResult = await pool.query(
                `SELECT c.id, c.name, c.party, COUNT(v.id) AS votes
                 FROM candidates c
                 LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
                 WHERE c.id = $2
                 GROUP BY c.id, c.name, c.party`,
                [election.id, election.winner_candidate_id]
            );
            winner = winnerResult.rows[0] || null;
        }

        res.json({
            election,
            candidates: candidates.rows,
            winner
        });

    } catch (err) {
        console.error("Get Current Election Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET ALL USERS
// GET /api/admin/users
// Returns all registered users with verification status
// No vote-candidate linkage exposed
// ============================================================
exports.getAllUsers = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT 
                username,
                full_name,
                email,
                phone,
                dob,
                id_type,
                id_number,
                id_image_path,
                verification_status,
                rejection_reason,
                created_at,
                last_login
             FROM users
             ORDER BY 
                CASE verification_status
                    WHEN 'pending' THEN 1
                    WHEN 'reupload_required' THEN 2
                    WHEN 'incomplete' THEN 3
                    WHEN 'verified' THEN 4
                    WHEN 'rejected' THEN 5
                END,
                created_at DESC`
        );

        res.json(result.rows);

    } catch (err) {
        console.error("Get All Users Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// VERIFY USER
// POST /api/admin/users/verify/:username
// Admin approves a user — sets status to verified
// ============================================================
exports.verifyUser = async (req, res) => {
    const { username } = req.params;

    try {
        const result = await pool.query(
            `UPDATE users 
             SET verification_status = 'verified', rejection_reason = NULL
             WHERE username = $1
             RETURNING username, full_name, verification_status`,
            [username]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "User not found." });
        }

        // Log action
        await pool.query(
            `INSERT INTO audit_log (user_id, action, timestamp)
             VALUES ($1, $2, NOW())`,
            [username, 'ADMIN_VERIFIED_USER']
        );

        // Notify only this voter (their room), not every client
        const io = req.app.get('io');
        if (io) {
            io.to(voterRoom(username)).emit('userStatusUpdate', {
                verification_status: 'verified'
            });
        }

        res.json({
            message: `${username} has been verified successfully.`,
            user: result.rows[0]
        });

    } catch (err) {
        console.error("Verify User Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// REJECT USER
// POST /api/admin/users/reject/:username
// Admin permanently rejects a user with a reason
// ============================================================
exports.rejectUser = async (req, res) => {
    const { username } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim() === '') {
        return res.status(400).json({ message: "A rejection reason is required." });
    }

    try {
        const result = await pool.query(
            `UPDATE users
             SET verification_status = 'rejected', rejection_reason = $1
             WHERE username = $2
             RETURNING username, full_name, verification_status`,
            [reason.trim(), username]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "User not found." });
        }

        // Log action
        await pool.query(
            `INSERT INTO audit_log (user_id, action, timestamp)
             VALUES ($1, $2, NOW())`,
            [username, `ADMIN_REJECTED_USER: ${reason.trim()}`]
        );

        // Notify the specific user
        const io = req.app.get('io');
        if (io) {
            io.to(voterRoom(username)).emit('userStatusUpdate', {
                verification_status: 'rejected',
                rejection_reason: reason.trim()
            });
        }

        res.json({
            message: `${username} has been rejected.`,
            user: result.rows[0]
        });

    } catch (err) {
        console.error("Reject User Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// REQUEST REUPLOAD
// POST /api/admin/users/reupload/:username
// Admin requests fresh documents from a user
// ============================================================
exports.requestReupload = async (req, res) => {
    const { username } = req.params;
    const { reason } = req.body;

    if (!reason || reason.trim() === '') {
        return res.status(400).json({ message: "A reason for re-upload request is required." });
    }

    try {
        const result = await pool.query(
            `UPDATE users
             SET verification_status = 'reupload_required', rejection_reason = $1
             WHERE username = $2
             RETURNING username, full_name, verification_status`,
            [reason.trim(), username]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "User not found." });
        }

        // Log action
        await pool.query(
            `INSERT INTO audit_log (user_id, action, timestamp)
             VALUES ($1, $2, NOW())`,
            [username, `ADMIN_REQUESTED_REUPLOAD: ${reason.trim()}`]
        );

        // Notify the specific user
        const io = req.app.get('io');
        if (io) {
            io.to(voterRoom(username)).emit('userStatusUpdate', {
                verification_status: 'reupload_required',
                rejection_reason: reason.trim()
            });
        }

        res.json({
            message: `Re-upload requested from ${username}.`,
            user: result.rows[0]
        });

    } catch (err) {
        console.error("Request Reupload Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// VIEW USER ID DOCUMENT
// GET /api/admin/users/id-image/:username
// Returns the ID document file with correct Content-Type
// Supports: jpg, png, pdf, doc, docx
// ============================================================
exports.getUserIdImage = async (req, res) => {
    const { username } = req.params;

    try {
        const result = await pool.query(
            'SELECT id_image_path FROM users WHERE username = $1',
            [username]
        );

        if (result.rows.length === 0 || !result.rows[0].id_image_path) {
            return res.status(404).json({ message: "No ID document found for this user." });
        }

        const filePath = path.join(__dirname, '..', result.rows[0].id_image_path);

        if (!fs.existsSync(filePath)) {
            return res.status(404).json({ message: "ID document file not found on server." });
        }

        // Set correct Content-Type based on file extension
        const ext = path.extname(filePath).toLowerCase();
        const contentTypes = {
            '.jpg':  'image/jpeg',
            '.jpeg': 'image/jpeg',
            '.png':  'image/png',
            '.pdf':  'application/pdf',
            '.doc':  'application/msword',
            '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        };

        const contentType = contentTypes[ext] || 'application/octet-stream';
        res.setHeader('Content-Type', contentType);

        // For Word docs trigger download with original filename
        if (ext === '.doc' || ext === '.docx') {
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="${username}_id${ext}"`
            );
        }

        res.sendFile(filePath);

    } catch (err) {
        console.error("Get ID Document Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// UPDATE CANDIDATE
// PUT /api/admin/election/candidate/:id
// Admin edits candidate name, party, platform inline
// ============================================================
exports.updateCandidate = async (req, res) => {
    const { id } = req.params;
    const { name, party, platform } = req.body;

    if (!name || name.trim() === '') {
        return res.status(400).json({ message: "Candidate name is required." });
    }

    try {
        const result = await pool.query(
            `UPDATE candidates
             SET name = $1, party = $2, platform = $3
             WHERE id = $4
             RETURNING *`,
            [name.trim(), party?.trim() || null, platform?.trim() || null, id]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "Candidate not found." });
        }

        res.json({
            message: "Candidate updated successfully.",
            candidate: result.rows[0]
        });

    } catch (err) {
        console.error("Update Candidate Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET AUDIT LOG
// GET /api/admin/audit-log
// Returns full audit log — most recent first
// ============================================================
exports.getAuditLog = async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT 
                a.id,
                a.user_id,
                CASE 
                    WHEN a.action LIKE 'VOTE_CAST for candidate_id:%' THEN 'VOTE_CAST'
                    ELSE a.action
                END AS action,
                a.timestamp,
                a.election_id,
                e.title AS election_title
             FROM audit_log a
             LEFT JOIN elections e ON a.election_id = e.id
             ORDER BY a.id DESC
             LIMIT 500`
        );

        res.json(result.rows);

    } catch (err) {
        console.error("Get Audit Log Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// RUN INTEGRITY CHECK
// GET /api/admin/integrity-check
// Facade Pattern: same logic as verify_tampering.js
// exposed via HTTP API without duplicating code
// ============================================================
exports.runIntegrityCheck = async (req, res) => {
    try {
        const { verifyIntegrity } = require('../verify_tampering');
        const result = await verifyIntegrity();
        res.json(result);
    } catch (err) {
        console.error("Integrity Check Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET ELECTION HISTORY — Fix 9
// GET /api/admin/election/history
// Returns all past elections with stats:
// winner, total registered users, votes cast, turnout %
// ============================================================
exports.getElectionHistory = async (req, res) => {
    try {
        const elections = await pool.query(
            `SELECT * FROM elections ORDER BY created_at DESC`
        );

        if (elections.rows.length === 0) {
            return res.json([]);
        }

        const history = await Promise.all(
            elections.rows.map(async (election) => {

                // Get candidates with vote counts
                const candidateResult = await pool.query(
                    `SELECT c.id, c.name, c.party, COUNT(v.id) AS votes
                     FROM candidates c
                     LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
                     WHERE c.election_id = $1
                     GROUP BY c.id, c.name, c.party
                     ORDER BY votes DESC`,
                    [election.id]
                );

                // Total votes cast in this election
                const totalVotes = candidateResult.rows.reduce(
                    (sum, c) => sum + parseInt(c.votes), 0
                );

                // Total registered users at time of election
                // (all users registered before election ended)
                const registeredResult = await pool.query(
                    `SELECT COUNT(*) FROM users
                     WHERE created_at <= $1`,
                    [election.end_time || new Date()]
                );

                const totalRegistered = parseInt(registeredResult.rows[0].count);

                // Turnout percentage
                const turnout = totalRegistered > 0
                    ? ((totalVotes / totalRegistered) * 100).toFixed(1)
                    : '0.0';

                // Winner details
                let winner = null;
                if (election.winner_candidate_id) {
                    const winnerRow = candidateResult.rows.find(
                        c => c.id === election.winner_candidate_id
                    );
                    winner = winnerRow || null;
                }

                return {
                    election_id: election.id,
                    title: election.title,
                    status: election.status,
                    start_time: election.start_time,
                    end_time: election.end_time,
                    created_at: election.created_at,
                    winner: winner ? {
                        id: winner.id,
                        name: winner.name,
                        party: winner.party,
                        votes: parseInt(winner.votes)
                    } : null,
                    is_tie: election.status === 'ended' && !election.winner_candidate_id,
                    candidates: candidateResult.rows.map(c => ({
                        id: c.id,
                        name: c.name,
                        party: c.party,
                        votes: parseInt(c.votes)
                    })),
                    total_votes: totalVotes,
                    total_registered: totalRegistered,
                    turnout_percent: turnout
                };
            })
        );

        res.json(history);

    } catch (err) {
        console.error("Get Election History Error:", err);
        res.status(500).json({ error: err.message });
    }
};


// ============================================================
// GET ELECTION RESULTS
// GET /api/admin/election/results/:id
// Returns vote counts per candidate for a given election
// Does NOT show who voted for whom
// ============================================================
exports.getElectionResults = async (req, res) => {
    const { id } = req.params;

    try {
        const result = await pool.query(
            `SELECT 
                c.id,
                c.name,
                c.party,
                COUNT(v.id) AS votes
             FROM candidates c
             LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
             WHERE c.election_id = $1
             GROUP BY c.id, c.name, c.party
             ORDER BY votes DESC`,
            [id]
        );

        const totalVotes = result.rows.reduce(
            (sum, r) => sum + parseInt(r.votes), 0
        );

        res.json({
            candidates: result.rows.map(r => ({
                ...r,
                votes: parseInt(r.votes),
                percentage: totalVotes > 0
                    ? ((parseInt(r.votes) / totalVotes) * 100).toFixed(1)
                    : '0.0'
            })),
            total_votes: totalVotes
        });

    } catch (err) {
        console.error("Get Election Results Error:", err);
        res.status(500).json({ error: err.message });
    }
};

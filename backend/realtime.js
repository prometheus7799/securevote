const { Server } = require('socket.io');
const jwt = require('jsonwebtoken');

const pool = require('./config/db');
const { corsOrigins } = require('./config/cors');
const { JWT_SECRET } = require('./middleware/authMiddleware');

// ============================================================
// Socket.IO — Observer Pattern, with rooms for private events
//
// Public events (election state, live tallies, winner) go to
// every connected client, logged in or not.
//
// Private events go to a room. A client that connects with a
// valid token in its handshake (io(url, { auth: { token } }))
// joins one room:
//   voter token -> "voter:<username>"  (their own status updates)
//   admin token -> "admins"            (new verification requests)
// Before this, a voter's status update was broadcast to every
// client under an event named after the voter, so anyone could
// listen for anyone's verification result or rejection reason.
//
// A missing, invalid or expired token is not an error: the client
// stays connected as anonymous and receives public events only.
// ============================================================
const ADMIN_ROOM = 'admins';
const voterRoom = (username) => `voter:${username}`;

const identify = (token) => {
    if (!token) return null;
    try {
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
        if (decoded.role === 'voter' && decoded.sub) return { role: 'voter', username: decoded.sub };
        if (decoded.role === 'admin') return { role: 'admin', username: decoded.username };
    } catch (err) {
        // invalid or expired: treated as anonymous
    }
    return null;
};

// Same tallies query as the REST endpoints
const tallies = async (electionId) => {
    const result = await pool.query(
        `SELECT c.id, c.name, c.party, c.platform, COUNT(v.id) AS votes
         FROM candidates c
         LEFT JOIN votes v ON c.id = v.candidate_id AND v.election_id = $1
         WHERE c.election_id = $1
         GROUP BY c.id, c.name, c.party, c.platform
         ORDER BY votes DESC`,
        [electionId]
    );
    return result.rows;
};

// On connection, sync the new client with the latest election's
// state, its vote counts, and the winner if it has ended.
const syncNewClient = async (socket) => {
    const electionResult = await pool.query(
        `SELECT * FROM elections
         ORDER BY created_at DESC
         LIMIT 1`
    );

    if (electionResult.rows.length === 0) {
        socket.emit("electionStateUpdate", { status: 'none' });
        return;
    }

    const election = electionResult.rows[0];

    socket.emit("electionStateUpdate", {
        status: election.status,
        election_id: election.id,
        title: election.title,
        start_time: election.start_time,
        end_time: election.end_time
    });

    const results = await tallies(election.id);
    socket.emit("voteUpdate", results);

    if (election.status === 'ended') {
        const topVotes = parseInt(results[0]?.votes || 0);
        const isTie = results.filter(r => parseInt(r.votes) === topVotes).length > 1;
        const winner = (!isTie && results.length > 0) ? results[0] : null;

        socket.emit("electionEnded", {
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
            total_votes: results.reduce((sum, r) => sum + parseInt(r.votes), 0)
        });
    }
};

const createRealtime = (httpServer) => {
    const io = new Server(httpServer, {
        cors: { origin: corsOrigins }
    });

    // Runs once per connection, before "connection"
    io.use((socket, next) => {
        socket.data.identity = identify(socket.handshake.auth?.token);
        next();
    });

    io.on("connection", async (socket) => {
        const who = socket.data.identity;
        if (who?.role === 'voter') socket.join(voterRoom(who.username));
        if (who?.role === 'admin') socket.join(ADMIN_ROOM);

        try {
            await syncNewClient(socket);
        } catch (err) {
            console.error("Socket connection sync error:", err.message);
        }
    });

    return io;
};

module.exports = { createRealtime, voterRoom, ADMIN_ROOM };

# SecureVote — Tamper-Evident Online Voting

An online voting system where every ballot is hash-chained to the one before it,
so any later edit to a stored vote is detectable. Voters register, upload an ID for
admin verification, and cast one vote per election; results update live.

## Features

| | |
|---|---|
| **Hash-chained ballots** | Each vote stores `hash = SHA-256(JSON [election_id, user_id, candidate_id, timestamp, prev_hash])`, with a separate chain per election starting from `"0"` |
| **Integrity check** | Re-walks every election's chain and reports the first record whose hash no longer matches (`GET /api/admin/integrity-check`, or `node verify_tampering.js`) |
| **Voter verification** | Voters upload an ID document; an admin verifies, rejects, or requests a re-upload before the voter can vote |
| **Voter sessions** | Login and registration return a voter JWT; every voting and profile endpoint takes the voter from the token, never from the request |
| **One vote per election** | Casting checks verification status, candidate membership, and prior votes inside a transaction that locks the election row, backed by `UNIQUE (user_id, election_id)` |
| **Live results** | Tallies and election state pushed to every client over Socket.IO; private events (a voter's verification result, new requests for admins) go only to that voter's or the admins' room, chosen from the token sent in the socket handshake |
| **Login protection** | Admin password checked against a bcrypt hash; 5 failed logins per username and IP in 15 minutes, then 429 |
| **Turnout report** | Votes per hour with a running total and turnout against verified voters, from one SQL query with a window function (`GET /api/admin/election/turnout/:id`) |
| **CORS allow-list** | Only the origins in `CORS_ORIGINS` may call the API from a browser |
| **Election scheduler** | A cron job starts elections at their start time, ends them at their end time, computes the winner (or a tie), and broadcasts it |
| **Audit log** | Every vote is recorded with user, election, and timestamp |

## Architecture

```
frontend/   React 19 (Create React App) — voter flow and admin dashboard
backend/    Node.js + Express 5 REST API, PostgreSQL via `pg`, Socket.IO, node-cron
  ├── routes/       auth, vote, admin endpoints
  ├── controllers/  vote casting and hash chaining, admin operations (MVC)
  ├── services/     auth service (Adapter)
  ├── middleware/   JWT auth, ID upload (multer), login rate limiter
  ├── app.js        the Express app (no server), so tests can start it
  ├── realtime.js   Socket.IO: handshake token -> voter or admin room
  ├── test/         node:test suite against an in-memory PostgreSQL
  └── verify_tampering.js   chain verification (Facade), CLI and API
```

Design patterns used: MVC, Facade (integrity check), Adapter (auth service),
Observer (Socket.IO broadcasts), and middleware chaining.

Tables: `users`, `elections`, `candidates`, `votes` (`prev_hash`, `hash`),
`audit_log`, `upload_history`.

## Running locally

Prerequisites: Node.js 18+, PostgreSQL.

```bash
# backend
cd backend
cp .env.example .env        # then fill in the database, JWT, admin and CORS values
npm run hash-password -- "your admin password"   # paste the output into ADMIN_PASSWORD_HASH
npm install
node init_db.js             # creates the tables, or upgrades an existing database
npm run dev                 # http://localhost:5000

# frontend (second terminal)
cd frontend
npm install
npm start                   # http://localhost:3000
```

## Tests

```bash
cd backend
npm test
```

The suite (31 tests, about 20 seconds) uses Node's built-in test runner. Each test
file starts PGlite, the PostgreSQL engine compiled to WebAssembly, in memory, builds
the schema with the real `init_db.js`, and calls the real API over HTTP and Socket.IO.
No database needs to be installed, and the tests never touch the database in `.env`.
GitHub Actions runs them on every push.

What they cover: voter and admin authentication, the login limiter, one vote per
election, votes taken from the token rather than the body, tampering detected as
`DATA_TAMPER` and deletion as `CHAIN_BREAK`, the chain verifying in a non-UTC time
zone, 20 simultaneous voters, private socket events reaching only their owner, the
CORS allow-list, and the turnout query.

One limit: PGlite serves one connection at a time, so concurrent votes are run one
after another there. The race tests check the outcome (no fork, one vote per voter),
but they would also pass without the `SELECT ... FOR UPDATE` row lock. The lock itself
was checked against a real PostgreSQL server; a CI job with a PostgreSQL service would
make that check automatic.

## API overview

| Area | Endpoints |
|---|---|
| Auth `/api/auth` | `POST /register`, `POST /login` (both return a voter token); `POST /upload-id`, `GET /profile/:username`, `GET /status/:username` (voter token, own account only) |
| Voting `/api/vote` | All need a voter token: `POST /cast`, `GET /results`, `GET /check/:username`, `GET /history/:username` (own account only) |
| Admin `/api/admin` | `POST /login` (public, rate-limited); admin token: elections (create, end, current, history, results, turnout), candidates, user verification, ID images, audit log, integrity check |

Tokens go in `Authorization: Bearer <token>`. Uploaded ID documents get random file
names and are served only through the admin ID-image endpoint.

const pool = require('./config/db');

async function initDB() {
    try {
        console.log("Initializing database tables...");

        // Users
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                username VARCHAR(255) UNIQUE NOT NULL,
                password VARCHAR(255) NOT NULL,
                full_name VARCHAR(255),
                dob DATE,
                email VARCHAR(255) UNIQUE,
                phone VARCHAR(255) UNIQUE,
                id_type VARCHAR(255),
                id_number VARCHAR(255),
                id_image_path VARCHAR(255),
                verification_status VARCHAR(50) DEFAULT 'incomplete',
                rejection_reason TEXT,
                created_at TIMESTAMP,
                last_login TIMESTAMP
            );
        `);

        // Elections
        await pool.query(`
            CREATE TABLE IF NOT EXISTS elections (
                id SERIAL PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                start_time TIMESTAMP,
                end_time TIMESTAMP,
                status VARCHAR(50) DEFAULT 'upcoming',
                created_at TIMESTAMP,
                winner_candidate_id INTEGER
            );
        `);

        // Candidates
        await pool.query(`
            CREATE TABLE IF NOT EXISTS candidates (
                id SERIAL PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                party VARCHAR(255),
                platform TEXT,
                election_id INTEGER REFERENCES elections(id) ON DELETE CASCADE
            );
        `);

        // Votes
        // timestamp is TIMESTAMPTZ so the hashed UTC instant reads back
        // unchanged in any server time zone. hash_version: see
        // computeVoteHash in verify_tampering.js (castVote writes 2).
        await pool.query(`
            CREATE TABLE IF NOT EXISTS votes (
                id SERIAL PRIMARY KEY,
                user_id VARCHAR(255),
                candidate_id INTEGER REFERENCES candidates(id) ON DELETE CASCADE,
                prev_hash VARCHAR(255),
                hash VARCHAR(255),
                hash_version SMALLINT NOT NULL DEFAULT 1,
                timestamp TIMESTAMPTZ,
                election_id INTEGER REFERENCES elections(id) ON DELETE CASCADE,
                CONSTRAINT votes_user_election_unique UNIQUE (user_id, election_id)
            );
        `);

        // Audit Log
        await pool.query(`
            CREATE TABLE IF NOT EXISTS audit_log (
                id SERIAL PRIMARY KEY,
                user_id VARCHAR(255),
                action VARCHAR(255),
                timestamp TIMESTAMP,
                election_id INTEGER
            );
        `);

        // Upload History
        await pool.query(`
            CREATE TABLE IF NOT EXISTS upload_history (
                id SERIAL PRIMARY KEY,
                username VARCHAR(255),
                file_path VARCHAR(255),
                uploaded_at TIMESTAMP
            );
        `);

        // ── Upgrades for databases created by an older version of this file ──
        // Each step is a no-op when the change is already there.

        await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS id_image_path VARCHAR(255)`);

        // votes.timestamp TIMESTAMP -> TIMESTAMPTZ. castVote always sent UTC
        // ISO strings, and TIMESTAMP kept their UTC digits, so read them as UTC.
        // Guarded by the current type: repeating it would shift the values.
        const voteTsType = await pool.query(
            `SELECT data_type FROM information_schema.columns
             WHERE table_schema = current_schema()
               AND table_name = 'votes' AND column_name = 'timestamp'`
        );
        if (voteTsType.rows[0]?.data_type === 'timestamp without time zone') {
            await pool.query(
                `ALTER TABLE votes ALTER COLUMN "timestamp" TYPE TIMESTAMPTZ
                 USING "timestamp" AT TIME ZONE 'UTC'`
            );
            console.log("votes.timestamp converted to TIMESTAMPTZ.");
        }

        // Existing votes keep version 1 (the old hash formula)
        await pool.query(`ALTER TABLE votes ADD COLUMN IF NOT EXISTS hash_version SMALLINT NOT NULL DEFAULT 1`);

        // One vote per user per election, enforced by the database.
        // Same name as the constraint above, so this is skipped on new tables.
        // Fails if the table already holds duplicate votes; remove those first.
        await pool.query(
            `CREATE UNIQUE INDEX IF NOT EXISTS votes_user_election_unique
             ON votes (user_id, election_id)`
        );

        console.log("Tables created successfully!");
    } catch (err) {
        console.error("Error creating tables:", err);
    } finally {
        pool.end();
    }
}

initDB();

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
        await pool.query(`
            CREATE TABLE IF NOT EXISTS votes (
                id SERIAL PRIMARY KEY,
                user_id VARCHAR(255),
                candidate_id INTEGER REFERENCES candidates(id) ON DELETE CASCADE,
                prev_hash VARCHAR(255),
                hash VARCHAR(255),
                timestamp TIMESTAMP,
                election_id INTEGER REFERENCES elections(id) ON DELETE CASCADE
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

        console.log("Tables created successfully!");
    } catch (err) {
        console.error("Error creating tables:", err);
    } finally {
        pool.end();
    }
}

initDB();

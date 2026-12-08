const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const pool = require('../config/db');
const { JWT_SECRET } = require('../middleware/authMiddleware');

const SALT_ROUNDS = 10;

// Lowercase letters, digits and underscore only. Usernames end up in
// audit logs and socket event names, so keep them plain.
const USERNAME_PATTERN = /^[a-z0-9_]{3,30}$/;

// ============================================================
// Auth Service — Adapter Pattern
//
// This service acts as an abstraction layer over authentication.
// Currently implements local bcrypt-based authentication.
//
// When Firebase is ready to be integrated:
// - Only this file needs to change
// - authRoutes.js, adminController.js, and all other files
//   remain completely untouched
//
// Firebase Transition Checklist (Future):
// 1. Install: npm install firebase-admin
// 2. Initialize Firebase Admin SDK here
// 3. Replace registerUser / loginUser with Firebase equivalents
// 4. Replace verifyToken with firebase.auth().verifyIdToken()
// 5. Remove bcrypt dependency
// ============================================================


// ============================================================
// ISSUE VOTER TOKEN
// Signed JWT the client sends as "Authorization: Bearer <token>".
// verifyVoterToken reads the voter's identity from `sub`.
// ============================================================
const issueVoterToken = (username) => {
    return jwt.sign(
        { sub: username, role: 'voter' },
        JWT_SECRET,
        { expiresIn: '8h' }
    );
};


// ============================================================
// REGISTER USER
// Hashes password and inserts new user into DB
// Returns { user, token } so the client is logged in straight away
// ============================================================
const registerUser = async ({ username, password, full_name, dob, email, phone }) => {

    if (!USERNAME_PATTERN.test(username)) {
        throw new Error('Username must be 3-30 characters: lowercase letters, digits or underscores.');
    }

    // Check if username already exists
    const existingUsername = await pool.query(
        'SELECT username FROM users WHERE username = $1',
        [username]
    );
    if (existingUsername.rows.length > 0) {
        throw new Error('Username already taken.');
    }

    // Check if email already exists
    const existingEmail = await pool.query(
        'SELECT email FROM users WHERE email = $1',
        [email]
    );
    if (existingEmail.rows.length > 0) {
        throw new Error('Email already registered.');
    }

    // Check if phone already exists
    const existingPhone = await pool.query(
        'SELECT phone FROM users WHERE phone = $1',
        [phone]
    );
    if (existingPhone.rows.length > 0) {
        throw new Error('Phone number already registered.');
    }

    // Age validation
    const age = new Date().getFullYear() - new Date(dob).getFullYear();
    if (age < 18) {
        throw new Error('You must be 18 or older to register.');
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    // Insert user
    const result = await pool.query(
        `INSERT INTO users 
            (username, password, full_name, dob, email, phone, verification_status, created_at)
         VALUES 
            ($1, $2, $3, $4, $5, $6, 'incomplete', NOW())
         RETURNING username, full_name, email, phone, dob, verification_status, created_at`,
        [username, hashedPassword, full_name, dob, email, phone]
    );

    return { user: result.rows[0], token: issueVoterToken(username) };
};


// ============================================================
// LOGIN USER
// Validates credentials and returns { user, token }
// ============================================================
const loginUser = async ({ username, password }) => {

    const result = await pool.query(
        'SELECT * FROM users WHERE username = $1',
        [username]
    );

    if (result.rows.length === 0) {
        throw new Error('Invalid credentials.');
    }

    const user = result.rows[0];

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
        throw new Error('Invalid credentials.');
    }

    // Update last login timestamp
    await pool.query(
        'UPDATE users SET last_login = NOW() WHERE username = $1',
        [username]
    );

    // Return safe user object (no password) and a voter session token
    return {
        user: {
            username: user.username,
            full_name: user.full_name,
            email: user.email,
            phone: user.phone,
            dob: user.dob,
            verification_status: user.verification_status,
            rejection_reason: user.rejection_reason,
            created_at: user.created_at,
            last_login: new Date()
        },
        token: issueVoterToken(user.username)
    };
};


// ============================================================
// GET USER PROFILE
// Returns full profile data for a given username
// The ID number is returned masked only, never in full
// ============================================================
const getUserProfile = async (username) => {

    const result = await pool.query(
        `SELECT 
            username,
            full_name,
            email,
            phone,
            dob,
            id_type,
            id_number,
            verification_status,
            rejection_reason,
            created_at,
            last_login
         FROM users 
         WHERE username = $1`,
        [username]
    );

    if (result.rows.length === 0) {
        throw new Error('User not found.');
    }

    const user = result.rows[0];

    // Mask ID number — show only last 4 characters
    if (user.id_number) {
        const masked = user.id_number.slice(-4).padStart(user.id_number.length, 'X');
        user.id_number_masked = masked;
    }
    delete user.id_number;

    return user;
};


// ============================================================
// VERIFY TOKEN (Placeholder for Firebase transition)
// Currently unused — will replace session-based auth
// when Firebase ID tokens are introduced
// ============================================================
const verifyToken = async (token) => {
    // Firebase transition:
    // const decodedToken = await admin.auth().verifyIdToken(token);
    // return decodedToken;
    throw new Error('Firebase token verification not yet implemented.');
};


module.exports = {
    registerUser,
    loginUser,
    getUserProfile,
    verifyToken
};

const bcrypt = require('bcrypt');
const pool = require('../config/db');

const SALT_ROUNDS = 10;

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
// REGISTER USER
// Hashes password and inserts new user into DB
// ============================================================
const registerUser = async ({ username, password, full_name, dob, email, phone }) => {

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

    return result.rows[0];
};


// ============================================================
// LOGIN USER
// Validates credentials and returns user data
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

    // Return safe user object (no password)
    return {
        username: user.username,
        full_name: user.full_name,
        email: user.email,
        phone: user.phone,
        dob: user.dob,
        verification_status: user.verification_status,
        rejection_reason: user.rejection_reason,
        created_at: user.created_at,
        last_login: new Date()
    };
};


// ============================================================
// GET USER PROFILE
// Returns full profile data for a given username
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

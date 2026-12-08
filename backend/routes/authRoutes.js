const express = require('express');
const path = require('path');
const fs = require('fs');
const router = express.Router();

const { registerUser, loginUser, getUserProfile } = require('../services/authService');
const { upload, getRelativePath } = require('../middleware/uploadMiddleware');
const { verifyVoterToken, requireSelf } = require('../middleware/authMiddleware');
const { createLoginLimiter } = require('../middleware/loginLimiter');
const { ADMIN_ROOM } = require('../realtime');
const pool = require('../config/db');

// 5 failed logins per username and IP in 15 minutes, then 429
const loginLimiter = createLoginLimiter();

// ============================================================
// Auth Routes
// Registration and login now go through authService
// which acts as the Firebase adapter layer
// ============================================================


// ============================================================
// Helper — Write to audit_log
// ============================================================
const logAction = async (userId, action, electionId = null) => {
    try {
        await pool.query(
            `INSERT INTO audit_log (user_id, action, timestamp, election_id)
             VALUES ($1, $2, NOW(), $3)`,
            [userId, action, electionId]
        );
    } catch (err) {
        console.error("Audit Log Error:", err.message);
    }
};


// ============================================================
// REGISTER
// POST /api/auth/register
// Collects: username, password, full_name, dob, email, phone
// Returns a voter token, like login
// ID upload happens separately after login
// ============================================================
router.post('/register', async (req, res) => {
    const { username, password, full_name, dob, email, phone } = req.body;

    if (!username || !password || !full_name || !dob || !email || !phone) {
        return res.status(400).json({
            message: "All fields are required: username, password, full name, date of birth, email, and phone."
        });
    }

    try {
        const { user, token } = await registerUser({ username, password, full_name, dob, email, phone });

        await logAction(username, 'USER_REGISTERED');

        res.json({
            message: "Registered successfully.",
            user,
            token
        });

    } catch (err) {
        console.error("Register Error:", err.message);
        res.status(400).json({ message: err.message });
    }
});


// ============================================================
// LOGIN
// POST /api/auth/login
// Returns a voter JWT: { sub: username, role: 'voter' }
// ============================================================
router.post('/login', loginLimiter, async (req, res) => {
    const { username, password } = req.body;

    if (!username || !password) {
        return res.status(400).json({ message: "Username and password are required." });
    }

    try {
        const { user, token } = await loginUser({ username, password });

        await logAction(username, 'LOGIN_SUCCESS');

        res.json({
            message: "Login successful.",
            user,
            token
        });

    } catch (err) {
        console.error("Login Error:", err.message);
        await logAction(username, 'LOGIN_FAILED');
        // 401, not 400: the request was well formed, the credentials were wrong
        res.status(401).json({ message: err.message });
    }
});


// ============================================================
// UPLOAD ID DOCUMENT
// POST /api/auth/upload-id
// Called after login when user completes their profile
// Accepts: id_type, id_number, file (image/pdf)
// The token is checked before multer runs, so anonymous requests
// never write a file. The user is the token's subject.
// ============================================================
router.post('/upload-id', verifyVoterToken, upload.single('id_image'), async (req, res) => {
    const username = req.user.sub;
    const { id_type, id_number } = req.body;

    // multer has already saved the file; remove it if the upload is refused
    const discardUpload = () => {
        if (req.file) fs.rmSync(req.file.path, { force: true });
    };

    if (!id_type || !id_number) {
        discardUpload();
        return res.status(400).json({
            message: "ID type and ID number are required."
        });
    }

    if (!req.file) {
        return res.status(400).json({
            message: "ID document image is required."
        });
    }

    try {
        // Check if user exists
        const userCheck = await pool.query(
            'SELECT username, verification_status FROM users WHERE username = $1',
            [username]
        );

        if (userCheck.rows.length === 0) {
            discardUpload();
            return res.status(404).json({ message: "User not found." });
        }

        const currentStatus = userCheck.rows[0].verification_status;

        // Only allow upload if status is incomplete, reupload_required
        // Verified and rejected users cannot re-upload
        if (currentStatus === 'verified') {
            discardUpload();
            return res.status(400).json({
                message: "Your account is already verified. No re-upload needed."
            });
        }

        if (currentStatus === 'rejected') {
            discardUpload();
            return res.status(400).json({
                message: "Your account has been permanently rejected. Contact the administrator."
            });
        }

        // Check if id_number is unique (excluding current user)
        const idCheck = await pool.query(
            'SELECT username FROM users WHERE id_number = $1 AND username != $2',
            [id_number, username]
        );

        if (idCheck.rows.length > 0) {
            discardUpload();
            return res.status(400).json({
                message: "This ID number is already registered with another account."
            });
        }

        // Get relative path to store in DB
        const relativePath = getRelativePath(req.file.path);

        // Delete old image file from filesystem if exists
        const oldImageResult = await pool.query(
            'SELECT id_image_path FROM users WHERE username = $1',
            [username]
        );

        if (oldImageResult.rows[0]?.id_image_path) {
            const oldPath = path.join(__dirname, '..', oldImageResult.rows[0].id_image_path);
            if (fs.existsSync(oldPath)) {
                fs.unlinkSync(oldPath);
            }
        }

        // Update user record
        await pool.query(
            `UPDATE users
             SET id_type = $1,
                 id_number = $2,
                 id_image_path = $3,
                 verification_status = 'pending',
                 rejection_reason = NULL
             WHERE username = $4`,
            [id_type, id_number, relativePath, username]
        );

        // Save to upload history
        await pool.query(
            `INSERT INTO upload_history (username, file_path, uploaded_at)
             VALUES ($1, $2, NOW())`,
            [username, relativePath]
        );

        await logAction(username, 'ID_DOCUMENT_UPLOADED');

        // Notify admins (their room only) that a verification request is pending
        const io = req.app.get('io');
        if (io) {
            io.to(ADMIN_ROOM).emit('newVerificationRequest', { username });
        }

        res.json({
            message: "ID document uploaded successfully. Your verification request is pending admin review.",
            verification_status: 'pending'
        });

    } catch (err) {
        console.error("Upload ID Error:", err.message);
        discardUpload();
        res.status(500).json({ error: err.message });
    }
});


// ============================================================
// GET PROFILE
// GET /api/auth/profile/:username  (own account only)
// Returns full profile with masked ID number
// ============================================================
router.get('/profile/:username', verifyVoterToken, requireSelf, async (req, res) => {
    try {
        const user = await getUserProfile(req.user.sub);
        res.json(user);
    } catch (err) {
        console.error("Profile Error:", err.message);
        res.status(404).json({ message: err.message });
    }
});


// ============================================================
// GET VERIFICATION STATUS
// GET /api/auth/status/:username  (own account only)
// Lightweight endpoint — only returns verification status
// Used by App.js to check user state on load
// ============================================================
router.get('/status/:username', verifyVoterToken, requireSelf, async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT verification_status, rejection_reason
             FROM users WHERE username = $1`,
            [req.user.sub]
        );

        if (result.rows.length === 0) {
            return res.status(404).json({ message: "User not found." });
        }

        res.json(result.rows[0]);

    } catch (err) {
        console.error("Status Check Error:", err.message);
        res.status(500).json({ error: err.message });
    }
});


module.exports = router;

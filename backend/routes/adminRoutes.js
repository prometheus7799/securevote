const express = require('express');
const router = express.Router();

const { verifyAdminToken } = require('../middleware/authMiddleware');

const {
    adminLogin,
    createElection,
    endElection,
    getCurrentElection,
    getElectionHistory,
    updateCandidate,
    getAllUsers,
    verifyUser,
    rejectUser,
    requestReupload,
    getUserIdImage,
    getAuditLog,
    runIntegrityCheck,
    getElectionResults
} = require('../controllers/adminController');

// ── AUTH (public) ────────────────────────────────────────────
router.post('/login', adminLogin);

// ── ELECTION MANAGEMENT ──────────────────────────────────────
router.post('/election/create',         verifyAdminToken, createElection);
router.post('/election/end/:id',        verifyAdminToken, endElection);
router.get('/election/current',         verifyAdminToken, getCurrentElection);
router.get('/election/history',         verifyAdminToken, getElectionHistory);
router.get('/election/results/:id',     verifyAdminToken, getElectionResults);
router.put('/election/candidate/:id',   verifyAdminToken, updateCandidate);

// ── USER / VOTER MANAGEMENT ──────────────────────────────────
router.get('/users',                        verifyAdminToken, getAllUsers);
router.post('/users/verify/:username',      verifyAdminToken, verifyUser);
router.post('/users/reject/:username',      verifyAdminToken, rejectUser);
router.post('/users/reupload/:username',    verifyAdminToken, requestReupload);
router.get('/users/id-image/:username',     verifyAdminToken, getUserIdImage);

// ── AUDIT & INTEGRITY ────────────────────────────────────────
router.get('/audit-log',       verifyAdminToken, getAuditLog);
router.get('/integrity-check', verifyAdminToken, runIntegrityCheck);

module.exports = router;

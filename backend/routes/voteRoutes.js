const express = require('express');
const router = express.Router();

const {
    castVote,
    getResults,
    checkUserVote,
    getVotingHistory
} = require('../controllers/voteController');

// ============================================================
// Vote Routes
// Changes from original:
// 1. getVotingHistory imported and registered
// ============================================================

// Cast vote
router.post('/cast', castVote);

// Get current election results
router.get('/results', getResults);

// Check if user has voted in current election
router.get('/check/:username', checkUserVote);

// Get full voting history for a user across all elections
router.get('/history/:username', getVotingHistory);

module.exports = router;

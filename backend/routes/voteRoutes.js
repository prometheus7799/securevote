const express = require('express');
const router = express.Router();

const { verifyVoterToken, requireSelf } = require('../middleware/authMiddleware');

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
// 2. Every route needs a voter token; the voter is req.user.sub
// ============================================================

router.use(verifyVoterToken);

// Cast vote (voter taken from the token, not the body)
router.post('/cast', castVote);

// Get current election results
router.get('/results', getResults);

// Check if user has voted in current election (own account only)
router.get('/check/:username', requireSelf, checkUserVote);

// Get full voting history for a user across all elections (own account only)
router.get('/history/:username', requireSelf, getVotingHistory);

module.exports = router;

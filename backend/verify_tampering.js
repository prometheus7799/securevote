const pool = require('./config/db');
const crypto = require('crypto');

// ============================================================
// Verify Tampering — Facade Pattern
//
// FIX 6: Integrity check now scoped per election_id
// Each election's vote chain is verified independently
// Prevents false COMPROMISED results caused by multiple
// elections each starting their own chain from prev_hash = "0"
//
// Two interfaces to the same logic:
// 1. CLI  — run: node verify_tampering.js
// 2. API  — called by adminController.runIntegrityCheck()
// ============================================================


// ============================================================
// VOTE HASH — the one definition, also used by castVote
//
// Version 2 (current): SHA-256 of a canonical JSON array
//   [election_id, user_id, candidate_id, timestamp, prev_hash]
// JSON keeps field boundaries unambiguous ("ab"+"12" can no
// longer equal "ab1"+"2") and covers election_id.
// The timestamp is the UTC ISO string. votes.timestamp is
// TIMESTAMPTZ, so it reads back as the same instant whatever
// the server's time zone.
//
// Version 1 (votes cast before this change): plain concatenation
// user_id + candidate_id + timestamp + prev_hash. Kept only so
// those existing chains still verify.
// ============================================================
const HASH_VERSION = 2;

const computeVoteHash = (vote) => {
    const timestampString = new Date(vote.timestamp).toISOString();

    const input = vote.hash_version === HASH_VERSION
        ? JSON.stringify([
            Number(vote.election_id),
            String(vote.user_id),
            Number(vote.candidate_id),
            timestampString,
            vote.prev_hash
        ])
        : vote.user_id + vote.candidate_id + timestampString + vote.prev_hash;

    return crypto
        .createHash('sha256')
        .update(input)
        .digest('hex');
};


// ============================================================
// VERIFY SINGLE ELECTION CHAIN
// Internal helper — verifies one election's vote chain
// ============================================================
const verifyElectionChain = async (election_id, election_title) => {
    const result = await pool.query(
        'SELECT * FROM votes WHERE election_id = $1 ORDER BY id ASC',
        [election_id]
    );

    const votes = result.rows;

    if (votes.length === 0) {
        return {
            election_id,
            election_title,
            secure: true,
            message: "No votes recorded for this election.",
            total_votes: 0,
            verified_links: [],
            tampered_at: null
        };
    }

    let previousHash = "0";
    let isSecure = true;
    const verifiedLinks = [];
    let tamperedAt = null;

    for (let i = 0; i < votes.length; i++) {
        const vote = votes[i];

        // Check 1: Structural chain integrity
        // Did someone delete or shuffle a vote?
        if (vote.prev_hash !== previousHash) {
            isSecure = false;
            tamperedAt = {
                vote_id: vote.id,
                type: 'CHAIN_BREAK',
                message: 'Broken chain link detected. A vote may have been deleted or reordered.',
                expected_prev_hash: previousHash.substring(0, 20) + '...',
                found_prev_hash: vote.prev_hash.substring(0, 20) + '...'
            };
            break;
        }

        // Check 2: Data integrity
        // Did someone alter the voter, candidate, election or time in the DB?
        const recomputedHash = computeVoteHash(vote);

        if (recomputedHash !== vote.hash) {
            isSecure = false;
            tamperedAt = {
                vote_id: vote.id,
                type: 'DATA_TAMPER',
                message: 'Vote data was silently altered. The user_id, candidate_id, election_id or timestamp was modified.',
                original_hash: vote.hash.substring(0, 20) + '...',
                recomputed_hash: recomputedHash.substring(0, 20) + '...'
            };
            break;
        }

        verifiedLinks.push({
            vote_id: vote.id,
            hash_preview: vote.hash.substring(0, 20) + '...',
            status: 'VERIFIED'
        });

        previousHash = vote.hash;
    }

    return {
        election_id,
        election_title,
        secure: isSecure,
        message: isSecure
            ? `All ${votes.length} votes verified. Chain integrity intact.`
            : "Tampering detected. This election's chain is compromised.",
        total_votes: votes.length,
        verified_links: verifiedLinks,
        tampered_at: tamperedAt
    };
};


// ============================================================
// CORE LOGIC — exported for API use
// Verifies ALL elections independently
// Returns per-election results + overall secure flag
// ============================================================
const verifyIntegrity = async () => {
    try {
        // Get all elections that have votes
        const electionsResult = await pool.query(
            `SELECT DISTINCT e.id, e.title
             FROM elections e
             INNER JOIN votes v ON e.id = v.election_id
             ORDER BY e.id ASC`
        );

        // Also check votes with NULL election_id (legacy votes)
        const nullVotesResult = await pool.query(
            `SELECT COUNT(*) FROM votes WHERE election_id IS NULL`
        );

        const elections = electionsResult.rows;

        if (elections.length === 0 && parseInt(nullVotesResult.rows[0].count) === 0) {
            return {
                overall_secure: true,
                message: "No votes recorded yet.",
                elections: []
            };
        }

        // Verify each election chain independently
        const electionResults = await Promise.all(
            elections.map(e => verifyElectionChain(e.id, e.title))
        );

        // Handle legacy votes with NULL election_id separately
        if (parseInt(nullVotesResult.rows[0].count) > 0) {
            const legacyResult = await pool.query(
                'SELECT * FROM votes WHERE election_id IS NULL ORDER BY id ASC'
            );

            const legacyVotes = legacyResult.rows;
            let previousHash = "0";
            let legacySecure = true;
            const legacyLinks = [];
            let legacyTamperedAt = null;

            for (let i = 0; i < legacyVotes.length; i++) {
                const vote = legacyVotes[i];

                if (vote.prev_hash !== previousHash) {
                    legacySecure = false;
                    legacyTamperedAt = {
                        vote_id: vote.id,
                        type: 'CHAIN_BREAK',
                        message: 'Broken chain link in legacy votes.',
                        expected_prev_hash: previousHash.substring(0, 20) + '...',
                        found_prev_hash: vote.prev_hash.substring(0, 20) + '...'
                    };
                    break;
                }

                const recomputedHash = computeVoteHash(vote);

                if (recomputedHash !== vote.hash) {
                    legacySecure = false;
                    legacyTamperedAt = {
                        vote_id: vote.id,
                        type: 'DATA_TAMPER',
                        message: 'Legacy vote data was altered.',
                        original_hash: vote.hash.substring(0, 20) + '...',
                        recomputed_hash: recomputedHash.substring(0, 20) + '...'
                    };
                    break;
                }

                legacyLinks.push({
                    vote_id: vote.id,
                    hash_preview: vote.hash.substring(0, 20) + '...',
                    status: 'VERIFIED'
                });

                previousHash = vote.hash;
            }

            electionResults.push({
                election_id: null,
                election_title: 'Legacy Votes (Pre-migration)',
                secure: legacySecure,
                message: legacySecure
                    ? `All ${legacyVotes.length} legacy votes verified.`
                    : "Tampering detected in legacy votes.",
                total_votes: legacyVotes.length,
                verified_links: legacyLinks,
                tampered_at: legacyTamperedAt
            });
        }

        // Overall secure only if ALL elections are secure
        const overallSecure = electionResults.every(r => r.secure);
        const totalVotes = electionResults.reduce((sum, r) => sum + r.total_votes, 0);

        return {
            overall_secure: overallSecure,
            message: overallSecure
                ? `All ${totalVotes} votes across ${electionResults.length} election(s) verified. Chain integrity intact.`
                : "Tampering detected in one or more elections.",
            total_votes: totalVotes,
            elections: electionResults
        };

    } catch (err) {
        throw new Error("Integrity scan failed: " + err.message);
    }
};


// ============================================================
// CLI INTERFACE
// Only runs when file is executed directly:
// node verify_tampering.js
// ============================================================
if (require.main === module) {

    (async () => {
        console.log("\n COMMENCING FULL BLOCKCHAIN CRYPTO SCAN...\n");

        try {
            const result = await verifyIntegrity();

            if (result.elections.length === 0) {
                console.log(" No votes recorded yet in the database.");
                process.exit(0);
            }

            result.elections.forEach(election => {
                console.log(`\n --- Election: ${election.election_title} (ID: ${election.election_id}) ---`);

                election.verified_links.forEach(link => {
                    console.log(` [Link ${link.vote_id}] Verified: ${link.hash_preview}`);
                });

                if (!election.secure && election.tampered_at) {
                    const t = election.tampered_at;
                    console.log(`\n TAMPERING DETECTED at Vote ID: ${t.vote_id}`);
                    console.log(`   Type: ${t.type}`);
                    console.log(`   ${t.message}`);

                    if (t.type === 'CHAIN_BREAK') {
                        console.log(`   Expected Prev Hash: ${t.expected_prev_hash}`);
                        console.log(`   Found Prev Hash:    ${t.found_prev_hash}`);
                    }

                    if (t.type === 'DATA_TAMPER') {
                        console.log(`   Original Hash:    ${t.original_hash}`);
                        console.log(`   Recomputed Hash:  ${t.recomputed_hash}`);
                    }

                    console.log(`   >> The cryptographic chain was broken here. <<\n`);
                } else {
                    console.log(` ${election.message}`);
                }
            });

            if (result.overall_secure) {
                console.log("\n RESULT: ALL VOTES 100% SECURE AND INTACT\n");
            } else {
                console.log("\n RESULT: DATABASE COMPROMISED\n");
            }

        } catch (err) {
            console.error(" Scanning Error:", err.message);
        } finally {
            process.exit(0);
        }
    })();
}


module.exports = { verifyIntegrity, computeVoteHash, HASH_VERSION };

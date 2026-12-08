import Login from "./Login";
import Register from "./Register";
import ProfileCompletion from "./components/ProfileCompletion";
import AdminLogin from "./components/AdminLogin";
import AdminDashboard from "./components/AdminDashboard";
import { useEffect, useState, useCallback, useRef } from "react";
import { io } from "socket.io-client";
import "./index.css";

// ============================================================
// Socket.io — single instance
// ============================================================
const socket = io("http://localhost:5000");

// ============================================================
// Helper — Authenticated fetch with the voter JWT
// The server takes the voter's identity from this token only.
// A 401 means it is missing, invalid or expired: drop the
// session and reload, which shows the login screen.
// ============================================================
const voterFetch = async (url, options = {}) => {
  const token = localStorage.getItem("voter_token");
  const res = await fetch(url, {
    ...options,
    headers: {
      ...(options.headers || {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (res.status === 401 && token) {
    localStorage.removeItem("voter_token");
    localStorage.removeItem("user_id");
    window.location.reload();
  }

  return res;
};

function App() {

  // ── Auth State ──────────────────────────────────────────────
  // A stored username without a token (sessions from before voter
  // tokens existed) counts as logged out.
  const [user, setUser] = useState(
    localStorage.getItem("voter_token") ? localStorage.getItem("user_id") : null
  );
  const [showRegister, setShowRegister] = useState(false);
  const [showAdminLogin, setShowAdminLogin] = useState(false);
  const [adminToken, setAdminToken] = useState(localStorage.getItem("admin_token"));

  // ── User Verification State ─────────────────────────────────
  const [verificationStatus, setVerificationStatus] = useState(null);
  const [rejectionReason, setRejectionReason] = useState(null);

  // ── FIX 5: Profile completion is now optional
  // showProfileCompletion only true when user explicitly clicks
  // "Complete Profile" button — NOT forced on login
  const [showProfileCompletion, setShowProfileCompletion] = useState(false);

  // ── Election State ──────────────────────────────────────────
  const [election, setElection] = useState(null);
  const [electionStatus, setElectionStatus] = useState(null);
  const [timeLeft, setTimeLeft] = useState(null);
  const [electionEnded, setElectionEnded] = useState(false);
  const [winnerData, setWinnerData] = useState(null);

  // ── Voting State ────────────────────────────────────────────
  const [results, setResults] = useState([]);
  const [hasVoted, setHasVoted] = useState(false);
  const [receiptHash, setReceiptHash] = useState(null);

  // ── Voting History ──────────────────────────────────────────
  const [votingHistory, setVotingHistory] = useState([]);

  // ── Modal State ─────────────────────────────────────────────
  const [showManifesto, setShowManifesto] = useState(null);
  const [showProfile, setShowProfile] = useState(false);
  const [profileData, setProfileData] = useState(null);

  // ============================================================
  // Fetch helpers
  // ============================================================
  const fetchVerificationStatus = useCallback(async (username) => {
    try {
      const res = await voterFetch(`http://localhost:5000/api/auth/status/${username}`);
      if (!res.ok) return;
      const data = await res.json();
      setVerificationStatus(data.verification_status);
      setRejectionReason(data.rejection_reason || null);
    } catch (err) {
      console.error("Status fetch error:", err);
    }
  }, []);

  const fetchVoteStatus = useCallback(async (username) => {
    try {
      const res = await voterFetch(`http://localhost:5000/api/vote/check/${username}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.voted) {
        setHasVoted(true);
        setReceiptHash(data.hash);
      } else {
        setHasVoted(false);
        setReceiptHash(null);
      }
    } catch (err) {
      console.error("Vote status error:", err);
    }
  }, []);

  const fetchVotingHistory = useCallback(async (username) => {
    try {
      const res = await voterFetch(`http://localhost:5000/api/vote/history/${username}`);
      if (!res.ok) return;
      const data = await res.json();
      setVotingHistory(data);
    } catch (err) {
      console.error("History fetch error:", err);
    }
  }, []);

  const fetchResults = useCallback(async () => {
    try {
      const res = await voterFetch("http://localhost:5000/api/vote/results");
      const data = await res.json();
      if (data.candidates && data.candidates.length > 0) {
        data.candidates.sort((a, b) => a.id - b.id);
        setResults(data.candidates);
      }
    } catch (err) {
      console.error("Results fetch error:", err);
    }
  }, []);

  const fetchElectionState = useCallback(async () => {
    try {
      const res = await voterFetch("http://localhost:5000/api/vote/results");
      const data = await res.json();

      if (data.election) {
        setElection(data.election);
        setElectionStatus(data.election.status);

        if (data.candidates) {
          data.candidates.sort((a, b) => a.id - b.id);
          setResults(data.candidates);
        }

        if (data.election.status === 'ended') {
          // Build winner data from vote counts
          const sorted = [...(data.candidates || [])].sort(
            (a, b) => parseInt(b.votes) - parseInt(a.votes)
          );
          const topVotes = parseInt(sorted[0]?.votes || 0);
          const isTie = sorted.length > 1 && sorted.filter(
            r => parseInt(r.votes) === topVotes
          ).length > 1;
          const winner = (!isTie && sorted.length > 0 && topVotes > 0) ? sorted[0] : null;
          const total = sorted.reduce((s, r) => s + parseInt(r.votes), 0);

          setElectionEnded(true);
          setWinnerData({
            is_tie: isTie,
            winner: winner ? {
              id: winner.id,
              name: winner.name,
              party: winner.party,
              votes: parseInt(winner.votes)
            } : null,
            results: sorted.map(r => ({
              id: r.id,
              name: r.name,
              party: r.party,
              votes: parseInt(r.votes)
            })),
            total_votes: total
          });
        } else {
          // Election is active or upcoming — clear ended state
          if (data.election.status === 'active') {
            setElectionEnded(false);
            setWinnerData(null);
          }
        }
      } else {
        setElection(null);
        setElectionStatus(null);
      }
    } catch (err) {
      console.error("Election state fetch error:", err);
    }
  }, []);

  // ============================================================
  // On user login — reset and load all state
  // ============================================================
  useEffect(() => {
    if (!user) return;

    setHasVoted(false);
    setReceiptHash(null);
    setProfileData(null);
    setShowProfile(false);
    setShowManifesto(null);
    setShowProfileCompletion(false);
    // Do NOT reset electionEnded or winnerData here
    // fetchElectionState will set them correctly based on DB

    fetchVerificationStatus(user);
    fetchVoteStatus(user);
    fetchVotingHistory(user);
    fetchElectionState();
  }, [user, fetchVerificationStatus, fetchVoteStatus, fetchVotingHistory, fetchElectionState]);

  const winnerElectionIdRef = useRef(null);

  // ── Refs to keep socket handlers up to date ─────────────────
  const fetchElectionStateRef = useRef(fetchElectionState);
  const fetchResultsRef = useRef(fetchResults);
  const fetchVoteStatusRef = useRef(fetchVoteStatus);
  const fetchVotingHistoryRef = useRef(fetchVotingHistory);
  const userRef = useRef(user);

  useEffect(() => { fetchElectionStateRef.current = fetchElectionState; }, [fetchElectionState]);
  useEffect(() => { fetchResultsRef.current = fetchResults; }, [fetchResults]);
  useEffect(() => { fetchVoteStatusRef.current = fetchVoteStatus; }, [fetchVoteStatus]);
  useEffect(() => { fetchVotingHistoryRef.current = fetchVotingHistory; }, [fetchVotingHistory]);
  useEffect(() => { userRef.current = user; }, [user]);

  // ============================================================
  // Polling — Check election state every 3 seconds
  // This is the reliable fallback that ensures winner screen
  // always shows regardless of socket timing issues
  // ============================================================
  useEffect(() => {
    if (!user) return;

    const poll = setInterval(async () => {
      try {
        const res = await voterFetch("http://localhost:5000/api/vote/results");
        const data = await res.json();

        if (!data.election) return;

        const status = data.election.status;

        if (status === 'ended') {
          const sorted = [...(data.candidates || [])].sort(
            (a, b) => parseInt(b.votes) - parseInt(a.votes)
          );
          const topVotes = parseInt(sorted[0]?.votes || 0);
          const isTie = sorted.length > 1 && sorted.filter(
            r => parseInt(r.votes) === topVotes
          ).length > 1;
          const winner = (!isTie && sorted.length > 0 && topVotes > 0) ? sorted[0] : null;
          const total = sorted.reduce((s, r) => s + parseInt(r.votes), 0);

          setElection(data.election);
          setElectionStatus('ended');
          setElectionEnded(true);
          setWinnerData({
            is_tie: isTie,
            winner: winner ? {
              id: winner.id,
              name: winner.name,
              party: winner.party,
              votes: parseInt(winner.votes)
            } : null,
            results: sorted.map(r => ({
              id: r.id,
              name: r.name,
              party: r.party,
              votes: parseInt(r.votes)
            })),
            total_votes: total
          });
        }

        if (status === 'active') {
          // Only update if not already showing winner for this same election
          if (!winnerElectionIdRef.current ||
              String(data.election.id) !== String(winnerElectionIdRef.current)) {
            setElection(data.election);
            setElectionStatus('active');
          }
        }

      } catch (err) {
        // Silent fail — polling
      }
    }, 3000);

    return () => clearInterval(poll);
  }, [user]);

  // ============================================================
  // Socket.io — Observer Pattern
  // Using refs so socket listeners are registered ONCE
  // ============================================================
  useEffect(() => {
    socket.on("electionStateUpdate", (data) => {
      if (data.status === "active") {
        // Only clear winner screen if this is a genuinely different election
        // than the one that just ended
        if (String(data.election_id) !== String(winnerElectionIdRef.current)) {
          setElection(data);
          setElectionStatus("active");
          setElectionEnded(false);
          setWinnerData(null);
          setHasVoted(false);
          setReceiptHash(null);
          fetchResultsRef.current();
          if (userRef.current) fetchVoteStatusRef.current(userRef.current);
        }
      }
      // upcoming and ended — do nothing
    });

    socket.on("electionEnded", (data) => {
      winnerElectionIdRef.current = String(data.election_id);
      setElectionEnded(true);
      setElectionStatus("ended");
      setElection(prev => prev ? { ...prev, status: "ended" } : prev);
      setWinnerData(data);
      if (userRef.current) fetchVotingHistoryRef.current(userRef.current);
    });

    socket.on("voteUpdate", (data) => {
      const sorted = [...data].sort((a, b) => a.id - b.id);
      setResults(sorted);
    });

    return () => {
      socket.off("electionStateUpdate");
      socket.off("electionEnded");
      socket.off("voteUpdate");
    };
  }, []);

  // ============================================================
  // Socket.io — User-specific verification status update
  // The socket reconnects with the voter token, so the server puts
  // it in this voter's own room; status updates are sent only there.
  // ============================================================
  useEffect(() => {
    if (!user) return;

    socket.auth = { token: localStorage.getItem("voter_token") };
    socket.disconnect().connect();

    socket.on("userStatusUpdate", async (data) => {
      setVerificationStatus(data.verification_status);

      if (data.rejection_reason) {
        setRejectionReason(data.rejection_reason);
      }

      if (data.verification_status === 'verified') {
        await fetchElectionStateRef.current();
        await fetchVoteStatusRef.current(user);
      }
    });

    return () => {
      socket.off("userStatusUpdate");
      // logged out: reconnect without a token (public events only)
      socket.auth = {};
      socket.disconnect().connect();
    };
  }, [user]);

  // ============================================================
  // Countdown timer — driven by backend election end_time
  // ============================================================
  useEffect(() => {
    if (!election?.end_time || electionStatus !== "active") {
      setTimeLeft(null);
      return;
    }

    const tick = () => {
      const remaining = Math.max(
        0,
        Math.floor((new Date(election.end_time) - new Date()) / 1000)
      );
      setTimeLeft(remaining);
    };

    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [election, electionStatus]);

  // ============================================================
  // Fetch profile data when modal opens
  // ============================================================
  useEffect(() => {
    if (user && showProfile && !profileData) {
      voterFetch(`http://localhost:5000/api/auth/profile/${user}`)
        .then(res => res.json())
        .then(data => setProfileData(data))
        .catch(console.error);
    }
  }, [user, showProfile, profileData]);

  // ============================================================
  // Helpers
  // ============================================================
  const formatTime = (seconds) => {
    if (seconds === null) return "--:--";
    const m = Math.floor(seconds / 60).toString().padStart(2, "0");
    const s = (seconds % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  };

  const getAge = (dob) => {
    if (!dob) return 0;
    return new Date().getFullYear() - new Date(dob).getFullYear();
  };

  const formatDateTime = (dt) => {
    if (!dt) return "—";
    return new Date(dt).toLocaleString("en-IN", {
      day: "2-digit", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit",
    });
  };

  // ============================================================
  // Handle Vote
  // ============================================================
  const handleVote = async (candidateId, candidateName) => {
    const confirmed = window.confirm(
      `You are about to cast your vote for "${candidateName}".\n\nOnce submitted, your vote is mathematically sealed and cannot be changed.\n\nDo you want to proceed?`
    );
    if (!confirmed) return;

    try {
      // The server identifies the voter from the token, not the body
      const res = await voterFetch("http://localhost:5000/api/vote/cast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ candidate_id: candidateId }),
      });

      const data = await res.json();

      if (res.ok) {
        setShowManifesto(null);
        const verifyRes = await voterFetch(`http://localhost:5000/api/vote/check/${user}`);
        const verifyData = await verifyRes.json();
        setHasVoted(true);
        setReceiptHash(verifyData.hash);
        fetchVotingHistory(user);
      } else {
        alert(data.message || data.error || "Could not cast vote. Please try again.");
      }
    } catch (err) {
      console.error(err);
      alert("Error casting vote.");
    }
  };

  // ============================================================
  // Handle Logout
  // ============================================================
  const handleLogout = () => {
    localStorage.removeItem("user_id");
    localStorage.removeItem("voter_token");
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_username");
    setUser(null);
    setAdminToken(null);
    setVerificationStatus(null);
    setElection(null);
    setElectionStatus(null);
    setElectionEnded(false);
    setWinnerData(null);
    setHasVoted(false);
    setReceiptHash(null);
    setShowProfileCompletion(false);
  };

  // ============================================================
  // STATE MACHINE
  // ============================================================

  // Admin screens
  if (adminToken) {
    return (
      <AdminDashboard
        onLogout={() => {
          localStorage.removeItem("admin_token");
          localStorage.removeItem("admin_username");
          setAdminToken(null);
        }}
      />
    );
  }

  if (showAdminLogin) {
    return (
      <AdminLogin
        onAdminLogin={(token) => {
          setAdminToken(token);
          setShowAdminLogin(false);
        }}
        onBackToUser={() => setShowAdminLogin(false)}
      />
    );
  }

  // User auth screens
  if (!user) {
    return showRegister ? (
      <Register setUser={setUser} setShowRegister={setShowRegister} />
    ) : (
      <div>
        <Login setUser={setUser} setShowRegister={setShowRegister} />
        <p className="auth-link-text" style={{ textAlign: "center", paddingBottom: "20px" }}>
          <span
            className="auth-link"
            style={{ fontSize: "0.85rem", color: "var(--text-muted)" }}
            onClick={() => setShowAdminLogin(true)}
          >
            Administrator Login
          </span>
        </p>
      </div>
    );
  }

  // FIX 5 + Reupload fix: Profile completion only when user explicitly clicks
  // For reupload_required: show a prompt screen first, not the form directly
  if (showProfileCompletion) {
    return (
      <ProfileCompletion
        verificationStatus={verificationStatus}
        rejectionReason={rejectionReason}
        onComplete={(newStatus) => {
          setVerificationStatus(newStatus);
          setShowProfileCompletion(false);
        }}
        onCancel={
          verificationStatus === "reupload_required"
            ? null
            : () => setShowProfileCompletion(false)
        }
      />
    );
  }

  // ============================================================
  // Inline status badge used in profile modal
  // ============================================================
  const StatusBadgeInline = ({ status }) => {
    const map = {
      incomplete: { label: "Profile Incomplete", color: "#94a3b8" },
      pending: { label: "Verification Pending", color: "#f59e0b" },
      verified: { label: "Verified Voter", color: "#10b981" },
      rejected: { label: "Verification Rejected", color: "#ef4444" },
      reupload_required: { label: "Re-upload Required", color: "#3b82f6" },
    };
    const s = map[status] || { label: status, color: "#94a3b8" };
    return (
      <span
        className="badge"
        style={{ background: s.color, marginTop: "6px", display: "inline-block" }}
      >
        {s.label}
      </span>
    );
  };

  // ============================================================
  // Render main content based on state
  // ============================================================
  const renderContent = () => {

    // Winner screen — checked FIRST before any verification status checks
    if (electionStatus === 'ended' && winnerData) {
      return (
        <div className="vote-container">
          <h1 className="vote-title">Election Results</h1>
          <div className="glass-panel text-center" style={{ maxWidth: "600px" }}>
            <p className="field-label" style={{ marginBottom: "10px" }}>
              {election?.title || "Election"} has concluded
            </p>

            {winnerData.is_tie ? (
              <>
                <h2 style={{ marginBottom: "10px" }}>Election resulted in a tie</h2>
                <p className="auth-link-text">Multiple candidates received equal votes.</p>
              </>
            ) : (
              <>
                <p className="auth-link-text" style={{ marginBottom: "6px" }}>Winner</p>
                <h2 className="voted-candidate">{winnerData.winner?.name}</h2>
                {winnerData.winner?.party && (
                  <p className="candidate-party-display">{winnerData.winner.party}</p>
                )}
                <p className="winner-votes-display">
                  {winnerData.winner?.votes} of {winnerData.total_votes} votes
                </p>
              </>
            )}

            <hr style={{ borderColor: "var(--border-light)", margin: "20px 0" }} />

            <p className="field-label" style={{ marginBottom: "12px" }}>Final Tally</p>
            {winnerData.results?.map((r, i) => (
              <div key={r.id} className="result-tally-row">
                <span className="result-rank">{i + 1}.</span>
                <span className="result-name">{r.name}</span>
                {r.party && <span className="result-party">{r.party}</span>}
                <span className="result-votes">{r.votes} votes</span>
              </div>
            ))}
          </div>
        </div>
      );
    }

    // Re-upload required — show prompt screen first
    if (verificationStatus === "reupload_required") {
      return (
        <div className="vote-container">
          <div className="glass-panel text-center" style={{ maxWidth: "520px" }}>
            <div className="status-icon status-icon--pending">&#9888;</div>
            <h2 style={{ marginBottom: "12px" }}>Document Re-upload Required</h2>
            {rejectionReason && (
              <div className="reupload-banner" style={{ textAlign: "left", marginBottom: "20px" }}>
                <strong>Admin Note:</strong> {rejectionReason}
              </div>
            )}
            <p className="auth-link-text" style={{ marginBottom: "24px" }}>
              The administrator has reviewed your document and requires you to upload a new one.
              Please prepare a clear, valid identity document before proceeding.
            </p>
            <button
              className="primary-btn"
              onClick={() => setShowProfileCompletion(true)}
            >
              Upload New Document
            </button>
          </div>
        </div>
      );
    }

    // Permanently rejected
    if (verificationStatus === "rejected") {
      return (
        <div className="vote-container">
          <div className="glass-panel text-center" style={{ maxWidth: "500px" }}>
            <div className="status-icon status-icon--error">&#10007;</div>
            <h2 style={{ marginBottom: "12px" }}>Verification Rejected</h2>
            <p className="auth-link-text">
              Your identity verification has been permanently rejected by the administrator.
            </p>
            {rejectionReason && (
              <div className="reupload-banner" style={{ marginTop: "16px" }}>
                <strong>Reason:</strong> {rejectionReason}
              </div>
            )}
            <p className="auth-link-text" style={{ marginTop: "16px", fontSize: "0.85rem" }}>
              If you believe this is an error, please contact the election administrator.
            </p>
          </div>
        </div>
      );
    }

    // FIX 5: Incomplete — show welcome screen with optional Complete Profile button
    if (verificationStatus === "incomplete" || verificationStatus === null) {
      return (
        <div className="vote-container">
          <div className="glass-panel text-center" style={{ maxWidth: "520px" }}>
            <div className="profile-avatar" style={{ margin: "0 auto 20px auto", fontSize: "1.8rem" }}>
              {(user || "?")[0].toUpperCase()}
            </div>
            <h2 style={{ marginBottom: "8px" }}>Welcome, {user}</h2>
            <p className="auth-link-text" style={{ marginBottom: "24px" }}>
              Your account has been created successfully.
            </p>

            <div className="welcome-info-box">
              <p className="field-label" style={{ marginBottom: "8px" }}>
                Next Step — Complete Your Profile
              </p>
              <p className="auth-link-text" style={{ fontSize: "0.9rem", marginTop: "0" }}>
                To participate in elections, submit your identity document
                for admin verification. You can do this anytime.
              </p>
            </div>

            <button
              className="primary-btn"
              style={{ marginTop: "20px" }}
              onClick={() => setShowProfileCompletion(true)}
            >
              Complete Profile Now
            </button>

            <p className="auth-link-text" style={{ marginTop: "12px", fontSize: "0.82rem" }}>
              You can also complete this later from your profile.
            </p>
          </div>
        </div>
      );
    }

    // Pending verification
    if (verificationStatus === "pending") {
      return (
        <div className="vote-container">
          <div className="glass-panel text-center" style={{ maxWidth: "500px" }}>
            <div className="status-icon status-icon--pending">&#8987;</div>
            <h2 style={{ marginBottom: "12px" }}>Verification Pending</h2>
            <p className="auth-link-text">
              Your identity document has been submitted and is awaiting admin review.
              You will be notified instantly once your account is verified.
            </p>
            <p className="auth-link-text" style={{ marginTop: "12px", fontSize: "0.85rem" }}>
              Keep this window open to receive an instant update without refreshing.
            </p>
          </div>
        </div>
      );
    }

    // Verified but no active election — standby screen
    // Only shows when election is not ended (ended shows winner above)
    if (verificationStatus === "verified" && electionStatus !== "active" && electionStatus !== "ended") {
      return (
        <div className="vote-container">
          <div className="glass-panel text-center" style={{ maxWidth: "500px" }}>
            <div className="status-icon status-icon--success">&#10003;</div>
            <h2 style={{ marginBottom: "8px" }}>You are a Verified Voter</h2>
            <p className="auth-link-text">
              No election is currently active. You will be notified when voting opens.
            </p>

            {votingHistory.length > 0 && (
              <div style={{ marginTop: "24px", textAlign: "left" }}>
                <p className="field-label" style={{ marginBottom: "12px" }}>
                  Your Voting History
                </p>
                {votingHistory.map(h => (
                  <div key={h.election_id} className="history-item">
                    <div className="history-election-title">{h.election_title}</div>
                    <div className="history-meta">
                      {new Date(h.start_time).toLocaleDateString()}
                    </div>
                    <div style={{ marginTop: "4px" }}>
                      <span className="badge" style={{ background: "var(--success)" }}>
                        Participated
                      </span>
                    </div>
                    {h.hash && (
                      <div className="history-hash">
                        Receipt: {h.hash.substring(0, 20)}...
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      );
    }

    // Active election — already voted — receipt centered properly
    if (hasVoted) {
      return (
        <div className="vote-container">
          <h1 className="vote-title">Official Ballot</h1>
          <div className="glass-panel text-center receipt-card" style={{ maxWidth: "500px" }}>
            <h2>Vote Cast Successfully</h2>
            <p className="auth-link-text">
              Your vote is recorded. Keep this receipt; it does not reveal your choice.
            </p>
            <div className="hash-receipt">
              <small>Cryptographic Hash Receipt</small>
              <div className="hash-code">{receiptHash}</div>
            </div>
            <p className="auth-link-text" style={{ fontSize: "0.8rem", marginTop: "10px" }}>
              Your vote is mathematically sealed on the blockchain. It cannot be altered or undone.
            </p>
          </div>
        </div>
      );
    }

    // Active election — timer expired on frontend
    if (timeLeft === 0) {
      return (
        <div className="vote-container">
          <h1 className="vote-title">Official Ballot</h1>
          <div className="candidates-grid">
            <div className="glass-panel text-center">
              <h2>Voting Window Closed</h2>
              <p className="auth-link-text">
                The voting window has expired. No further votes can be cast.
              </p>
            </div>
          </div>
        </div>
      );
    }

    // Active election — show ballot
    return (
      <div className="vote-container">
        <h1 className="vote-title">Official Ballot</h1>

        {election && (
          <p className="field-label" style={{ marginBottom: "16px" }}>
            {election.title}
          </p>
        )}

        <div className="countdown-box">
          <span className="timer-label">Voting Window Closes In:</span>
          <span className={`timer-clock ${timeLeft !== null && timeLeft < 60 ? "urgent" : ""}`}>
            {formatTime(timeLeft)}
          </span>
        </div>

        <div className="candidates-grid">
          {results.map((item) => (
            <div key={item.id} className="candidate-card">
              <div>
                <span className="candidate-name">{item.name}</span>
                {item.party && (
                  <span className="candidate-party-display"> — {item.party}</span>
                )}
              </div>
              <div style={{ display: "flex", gap: "10px" }}>
                <button className="secondary-btn" onClick={() => setShowManifesto(item)}>
                  View Platform
                </button>
                <button className="vote-action-btn" onClick={() => handleVote(item.id, item.name)}>
                  Cast Vote
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // ============================================================
  // Profile Modal
  // ============================================================
  const renderProfileModal = () => {
    if (!showProfile || !profileData) return null;

    return (
      <div className="modal-overlay" onClick={() => setShowProfile(false)}>
        <div className="modal-content profile-modal" onClick={e => e.stopPropagation()}>
          <button className="close-btn" onClick={() => setShowProfile(false)}>&times;</button>

          {/* Header */}
          <div className="profile-header">
            <div className="profile-avatar">
              {(profileData.full_name || profileData.username || "?")[0].toUpperCase()}
            </div>
            <div>
              <h2 style={{ marginBottom: "4px" }}>{profileData.full_name || profileData.username}</h2>
              <p style={{ color: "var(--text-muted)" }}>@{profileData.username}</p>
              <StatusBadgeInline status={profileData.verification_status} />
            </div>
          </div>

          <hr style={{ borderColor: "var(--border-light)", margin: "20px 0" }} />

          {/* Personal Details */}
          <div className="profile-section">
            <p className="profile-section-title">Personal Details</p>
            <div className="profile-grid">
              <div className="profile-item">
                <span className="detail-label">Date of Birth</span>
                <span className="detail-value">
                  {profileData.dob
                    ? `${new Date(profileData.dob).toLocaleDateString()} — ${getAge(profileData.dob)} years old`
                    : "—"}
                </span>
              </div>
              <div className="profile-item">
                <span className="detail-label">Email</span>
                <span className="detail-value">{profileData.email || "—"}</span>
              </div>
              <div className="profile-item">
                <span className="detail-label">Phone</span>
                <span className="detail-value">{profileData.phone || "—"}</span>
              </div>
            </div>
          </div>

          <hr style={{ borderColor: "var(--border-light)", margin: "20px 0" }} />

          {/* Identity */}
          <div className="profile-section">
            <p className="profile-section-title">Identity Document</p>

            {/* FIX 5: Complete Profile button accessible from profile modal */}
            {(profileData.verification_status === "incomplete") && (
              <button
                className="primary-btn btn-sm"
                style={{ marginBottom: "14px" }}
                onClick={() => {
                  setShowProfile(false);
                  setShowProfileCompletion(true);
                }}
              >
                Complete Profile
              </button>
            )}

            <div className="profile-grid">
              <div className="profile-item">
                <span className="detail-label">ID Type</span>
                <span className="detail-value">{profileData.id_type || "Not uploaded"}</span>
              </div>
              <div className="profile-item">
                <span className="detail-label">ID Number</span>
                <span className="detail-value">{profileData.id_number_masked || "—"}</span>
              </div>
            </div>
            {profileData.rejection_reason && (
              <div className="reupload-banner" style={{ marginTop: "12px" }}>
                <strong>Admin Note:</strong> {profileData.rejection_reason}
              </div>
            )}
          </div>

          <hr style={{ borderColor: "var(--border-light)", margin: "20px 0" }} />

          {/* Voting History — only participated elections */}
          <div className="profile-section">
            <p className="profile-section-title">Voting History</p>
            {votingHistory.length === 0 ? (
              <p className="auth-link-text">You have not participated in any elections yet.</p>
            ) : (
              votingHistory.map(h => (
                <div key={h.election_id} className="history-item">
                  <div className="history-election-title">{h.election_title}</div>
                  <div className="history-meta">
                    {new Date(h.start_time).toLocaleDateString()} —{" "}
                    <span className={h.election_status === "active" ? "text-success" : ""}>
                      {h.election_status}
                    </span>
                  </div>
                  <div style={{ marginTop: "4px" }}>
                    <span className="badge" style={{ background: "var(--success)" }}>
                      Participated
                    </span>
                  </div>
                  {h.hash && (
                    <div className="history-hash">
                      Receipt: {h.hash.substring(0, 20)}...
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <hr style={{ borderColor: "var(--border-light)", margin: "20px 0" }} />

          {/* Account */}
          <div className="profile-section">
            <p className="profile-section-title">Account</p>
            <div className="profile-grid">
              <div className="profile-item">
                <span className="detail-label">Member Since</span>
                <span className="detail-value">{formatDateTime(profileData.created_at)}</span>
              </div>
              <div className="profile-item">
                <span className="detail-label">Last Login</span>
                <span className="detail-value">{formatDateTime(profileData.last_login)}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================
  // Manifesto Modal
  // ============================================================
  const renderManifestoModal = () => {
    if (!showManifesto) return null;

    return (
      <div className="modal-overlay" onClick={() => setShowManifesto(null)}>
        <div className="modal-content" onClick={e => e.stopPropagation()}>
          <button className="close-btn" onClick={() => setShowManifesto(null)}>&times;</button>
          <h2 style={{ fontSize: "2rem" }}>{showManifesto.name}'s Platform</h2>
          {showManifesto.party && (
            <p style={{ color: "var(--text-muted)", marginTop: "6px" }}>{showManifesto.party}</p>
          )}
          <hr style={{ borderColor: "rgba(255,255,255,0.1)", margin: "15px 0 25px 0" }} />
          <p style={{ lineHeight: 1.8, fontSize: "1.1rem", color: "#e2e8f0", marginBottom: "35px" }}>
            {showManifesto.platform || "No platform statement provided."}
          </p>
          <button
            className="primary-btn"
            onClick={() => handleVote(showManifesto.id, showManifesto.name)}
          >
            Lock in vote for {showManifesto.name}
          </button>
        </div>
      </div>
    );
  };

  // ============================================================
  // Main Render
  // ============================================================
  return (
    <div>
      {renderManifestoModal()}
      {renderProfileModal()}

      {/* Navbar */}
      <div className="navbar">
        <div className="brand-title">SecureVote Protocol</div>
        <div style={{ display: "flex", alignItems: "center", gap: "15px" }}>
          <button className="secondary-btn" onClick={() => {
            setShowProfile(true);
            setProfileData(null);
          }}>
            My Profile
          </button>
          <button className="danger-btn" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>

      {renderContent()}
    </div>
  );
}

export default App;

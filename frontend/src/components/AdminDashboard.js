import { useState, useEffect, useCallback } from "react";
import "../index.css";

const API = "http://localhost:5000/api/admin";

// ============================================================
// Helper — Authenticated fetch with admin JWT
// ============================================================
const adminFetch = (url, options = {}) => {
  const token = localStorage.getItem("admin_token");
  return fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
};

// ============================================================
// Helper — Format datetime for display
// ============================================================
const formatDateTime = (dt) => {
  if (!dt) return "—";
  return new Date(dt).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

// ============================================================
// Helper — Verification status badge
// ============================================================
const StatusBadge = ({ status }) => {
  const map = {
    incomplete: { label: "Incomplete", cls: "badge-grey" },
    pending: { label: "Pending", cls: "badge-yellow" },
    verified: { label: "Verified", cls: "badge-green" },
    rejected: { label: "Rejected", cls: "badge-red" },
    reupload_required: { label: "Re-upload Required", cls: "badge-blue" },
  };
  const s = map[status] || { label: status, cls: "badge-grey" };
  return <span className={`status-badge ${s.cls}`}>{s.label}</span>;
};

// ============================================================
// TAB 1 — Election Control
// ============================================================
function ElectionControl({ token }) {
  const [election, setElection] = useState(null);
  const [candidates, setCandidates] = useState([]);
  const [winner, setWinner] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // Create election form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [title, setTitle] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [formCandidates, setFormCandidates] = useState([
    { name: "", party: "", platform: "" },
    { name: "", party: "", platform: "" },
  ]);

  // Inline candidate editing
  const [editingCandidate, setEditingCandidate] = useState(null);
  const [editForm, setEditForm] = useState({ name: "", party: "", platform: "" });

  const fetchElection = useCallback(async () => {
    try {
      const res = await adminFetch(`${API}/election/current`);
      const data = await res.json();
      setElection(data.election);
      setCandidates(data.candidates || []);
      setWinner(data.winner || null);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchElection(); }, [fetchElection]);

  // Auto-refresh when scheduler changes election status
  useEffect(() => {
    const socketUrl = "http://localhost:5000";
    const { io } = require("socket.io-client");
    // The admin token puts this socket in the server's "admins" room
    const adminSocket = io(socketUrl, { auth: { token: localStorage.getItem("admin_token") } });

    adminSocket.on("electionStateUpdate", () => {
      fetchElection();
    });

    adminSocket.on("electionEnded", () => {
      fetchElection();
    });

    return () => {
      adminSocket.disconnect();
    };
  }, [fetchElection]);

  const addCandidate = () => {
    setFormCandidates([...formCandidates, { name: "", party: "", platform: "" }]);
  };

  const removeCandidate = (index) => {
    if (formCandidates.length <= 2) return;
    setFormCandidates(formCandidates.filter((_, i) => i !== index));
  };

  const updateCandidateForm = (index, field, value) => {
    const updated = [...formCandidates];
    updated[index][field] = value;
    setFormCandidates(updated);
  };

  const handleCreate = async () => {
    if (!title || !startTime || !endTime) {
      setError("Title, start time, and end time are required.");
      return;
    }
    const validCandidates = formCandidates.filter(c => c.name.trim() !== "");
    if (validCandidates.length < 2) {
      setError("At least 2 candidates with names are required.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const res = await adminFetch(`${API}/election/create`, {
        method: "POST",
        body: JSON.stringify({ title, start_time: startTime, end_time: endTime, candidates: validCandidates }),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.message); return; }
      setSuccess("Election created successfully.");
      setShowCreateForm(false);
      setTitle(""); setStartTime(""); setEndTime("");
      setFormCandidates([{ name: "", party: "", platform: "" }, { name: "", party: "", platform: "" }]);
      fetchElection();
    } catch (err) {
      setError("Server error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleEnd = async () => {
    if (!window.confirm("End this election now? This action cannot be undone.")) return;
    try {
      const res = await adminFetch(`${API}/election/end/${election.id}`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) { setError(data.message); return; }
      setSuccess("Election ended. Winner has been announced.");
      fetchElection();
    } catch (err) { setError("Server error."); }
  };

  // Start inline edit for a candidate
  const startEdit = (candidate) => {
    setEditingCandidate(candidate.id);
    setEditForm({ name: candidate.name, party: candidate.party || "", platform: candidate.platform || "" });
  };

  // Save inline edit
  const saveEdit = async (candidateId) => {
    if (!editForm.name.trim()) { setError("Candidate name is required."); return; }
    try {
      const res = await adminFetch(`${API}/election/candidate/${candidateId}`, {
        method: "PUT",
        body: JSON.stringify(editForm),
      });
      const data = await res.json();
      if (!res.ok) { setError(data.message); return; }
      setSuccess("Candidate updated successfully.");
      setEditingCandidate(null);
      fetchElection();
    } catch (err) { setError("Server error."); }
  };

  if (loading) return <div className="tab-loading">Loading election data...</div>;

  return (
    <div className="tab-content">
      <div className="tab-header">
        <h2 className="tab-title">Election Control</h2>
        {/* Show Create button only when no active/upcoming election */}
        {(!election || election.status === "ended") && (
          <button className="primary-btn btn-sm" onClick={() => { setShowCreateForm(!showCreateForm); setError(""); setSuccess(""); }}>
            {showCreateForm ? "Cancel" : "Create New Election"}
          </button>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}
      {success && <div className="success-banner">{success}</div>}

      {/* Create Election Form */}
      {showCreateForm && (
        <div className="admin-card">
          <h3 className="card-subtitle">New Election Details</h3>
          <div className="form-group">
            <label className="field-label">Election Title</label>
            <input className="input-field" placeholder="e.g. Student Council Election 2025" value={title} onChange={e => setTitle(e.target.value)} />
          </div>
          <div className="form-row-two">
            <div className="form-group">
              <label className="field-label">Start Date and Time</label>
              <input type="datetime-local" className="input-field" value={startTime} onChange={e => setStartTime(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="field-label">End Date and Time</label>
              <input type="datetime-local" className="input-field" value={endTime} onChange={e => setEndTime(e.target.value)} />
            </div>
          </div>
          <h3 className="card-subtitle" style={{ marginTop: "20px" }}>Candidates</h3>
          {formCandidates.map((c, i) => (
            <div key={i} className="candidate-form-block">
              <div className="candidate-form-header">
                <span className="field-label">Candidate {i + 1}</span>
                {formCandidates.length > 2 && (
                  <button className="remove-btn" onClick={() => removeCandidate(i)}>Remove</button>
                )}
              </div>
              <div className="form-row-two">
                <div className="form-group">
                  <input className="input-field" placeholder="Full name" value={c.name} onChange={e => updateCandidateForm(i, "name", e.target.value)} />
                </div>
                <div className="form-group">
                  <input className="input-field" placeholder="Party / Affiliation" value={c.party} onChange={e => updateCandidateForm(i, "party", e.target.value)} />
                </div>
              </div>
              <div className="form-group">
                <textarea className="input-field textarea-field" placeholder="Candidate platform / manifesto" value={c.platform} onChange={e => updateCandidateForm(i, "platform", e.target.value)} rows={3} />
              </div>
            </div>
          ))}
          <button className="secondary-btn" onClick={addCandidate} style={{ marginBottom: "20px" }}>+ Add Another Candidate</button>
          <button className="primary-btn" onClick={handleCreate} disabled={loading}>{loading ? "Creating..." : "Create Election"}</button>
        </div>
      )}

      {/* Current Election — only show if upcoming or active */}
      {election && election.status !== "ended" && (
        <div className="admin-card">
          <div className="election-status-row">
            <div>
              <h3 className="election-title-display">{election.title}</h3>
              <p className="field-label" style={{ marginTop: "6px" }}>
                {formatDateTime(election.start_time)} — {formatDateTime(election.end_time)}
              </p>
            </div>
            <span className={`election-status-badge status-${election.status}`}>
              {election.status.toUpperCase()}
            </span>
          </div>

          {/* Candidates with inline edit */}
          {candidates.length > 0 && (
            <div style={{ marginTop: "20px" }}>
              <p className="field-label" style={{ marginBottom: "12px" }}>Candidates</p>
              <div className="candidates-admin-list">
                {candidates.map(c => (
                  <div key={c.id} className="candidate-admin-item">
                    {editingCandidate === c.id ? (
                      // Inline edit form
                      <div>
                        <div className="form-row-two" style={{ marginBottom: "8px" }}>
                          <input
                            className="input-field"
                            placeholder="Candidate name"
                            value={editForm.name}
                            onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                            style={{ marginBottom: "0" }}
                          />
                          <input
                            className="input-field"
                            placeholder="Party / Affiliation"
                            value={editForm.party}
                            onChange={e => setEditForm({ ...editForm, party: e.target.value })}
                            style={{ marginBottom: "0" }}
                          />
                        </div>
                        <textarea
                          className="input-field textarea-field"
                          placeholder="Platform / Manifesto"
                          value={editForm.platform}
                          onChange={e => setEditForm({ ...editForm, platform: e.target.value })}
                          rows={3}
                          style={{ marginBottom: "8px" }}
                        />
                        <div style={{ display: "flex", gap: "8px" }}>
                          <button className="verify-btn" onClick={() => saveEdit(c.id)}>Save</button>
                          <button className="secondary-btn btn-sm" onClick={() => setEditingCandidate(null)}>Cancel</button>
                        </div>
                      </div>
                    ) : (
                      // Display mode
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                        <div style={{ flex: 1 }}>
                          <div>
                            <span className="candidate-name">{c.name}</span>
                            {c.party && <span className="candidate-party"> — {c.party}</span>}
                          </div>
                          {c.platform ? (
                            <p className="candidate-platform-text">{c.platform}</p>
                          ) : (
                            <p className="candidate-platform-text" style={{ color: "#ef4444", fontStyle: "italic" }}>
                              No platform statement — click Edit to add
                            </p>
                          )}
                        </div>
                        <button
                          className="secondary-btn btn-sm"
                          style={{ marginLeft: "12px", flexShrink: 0 }}
                          onClick={() => startEdit(c)}
                        >
                          Edit
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action Buttons */}
          <div className="election-actions">
            {election.status === "upcoming" && (
              <div className="upcoming-info-box">
                <p className="field-label" style={{ marginBottom: "4px" }}>Scheduled to start automatically</p>
                <p style={{ color: "var(--text-muted)", fontSize: "0.88rem" }}>
                  Election will open for verified voters at {formatDateTime(election.start_time)}. No manual action required.
                </p>
              </div>
            )}
            {election.status === "active" && (
              <button className="danger-btn" onClick={handleEnd}>End Election Now</button>
            )}
          </div>
        </div>
      )}

      {/* No election yet */}
      {!election && !showCreateForm && (
        <div className="admin-card text-center">
          <p className="auth-link-text">No election has been created yet.</p>
          <button className="primary-btn btn-sm" style={{ marginTop: "15px" }} onClick={() => setShowCreateForm(true)}>
            Create First Election
          </button>
        </div>
      )}

      {/* Past Elections History Panel */}
      <PastElections />
    </div>
  );
}


// ============================================================
// PAST ELECTIONS — Fix 9
// Shows all elections with winner, registered users,
// votes cast, and turnout percentage
// ============================================================
function PastElections() {
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(null);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await adminFetch(`${API}/election/history`);
      const data = await res.json();
      setHistory(data.filter(e => e.status === 'ended'));
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchHistory(); }, [fetchHistory]);

  // Auto-refresh when election ends
  useEffect(() => {
    const { io } = require("socket.io-client");
    const s = io("http://localhost:5000");
    s.on("electionEnded", () => { fetchHistory(); });
    s.on("electionStateUpdate", (data) => {
      if (data.status === "ended") fetchHistory();
    });
    return () => s.disconnect();
  }, [fetchHistory]);

  if (loading) return null;
  if (history.length === 0) return null;

  return (
    <div style={{ marginTop: "32px" }}>
      <div className="tab-header" style={{ marginBottom: "16px" }}>
        <h2 className="tab-title" style={{ fontSize: "1.2rem" }}>Past Elections</h2>
        <span className="field-label">{history.length} completed</span>
      </div>

      {history.map(e => (
        <div key={e.election_id} className="admin-card" style={{ marginBottom: "12px" }}>

          {/* Election Header Row */}
          <div
            className="election-status-row"
            style={{ cursor: "pointer" }}
            onClick={() => setExpanded(expanded === e.election_id ? null : e.election_id)}
          >
            <div>
              <h3 className="election-title-display" style={{ fontSize: "1.05rem" }}>
                {e.title}
              </h3>
              <p className="field-label" style={{ marginTop: "4px" }}>
                {formatDateTime(e.start_time)} — {formatDateTime(e.end_time)}
              </p>
            </div>
            <span className="election-status-badge status-ended">ENDED</span>
          </div>

          {/* Stats Row */}
          <div className="past-election-stats">
            <div className="stat-item">
              <span className="stat-value">{e.total_votes}</span>
              <span className="stat-label">Votes Cast</span>
            </div>
            <div className="stat-item">
              <span className="stat-value">{e.total_registered}</span>
              <span className="stat-label">Registered</span>
            </div>
            <div className="stat-item">
              <span className="stat-value">{e.turnout_percent}%</span>
              <span className="stat-label">Turnout</span>
            </div>
            <div className="stat-item">
              <span className="stat-value" style={{ color: "var(--success)" }}>
                {e.winner ? e.winner.name : "Tie"}
              </span>
              <span className="stat-label">Winner</span>
            </div>
          </div>

          {/* Expandable candidate breakdown */}
          {expanded === e.election_id && (
            <div style={{ marginTop: "16px", borderTop: "1px solid var(--border-light)", paddingTop: "16px" }}>
              <p className="field-label" style={{ marginBottom: "10px" }}>
                Final Results
              </p>
              {e.candidates.map((c, i) => (
                <div key={c.id} className="result-tally-row">
                  <span className="result-rank">{i + 1}.</span>
                  <span className="result-name">{c.name}</span>
                  {c.party && <span className="result-party">{c.party}</span>}
                  <span className="result-votes">{c.votes} votes</span>
                  {e.winner && c.id === e.winner.id && (
                    <span className="badge" style={{ background: "var(--success)", marginLeft: "8px" }}>
                      Winner
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          <button
            className="secondary-btn btn-sm"
            style={{ marginTop: "12px", fontSize: "0.8rem" }}
            onClick={() => setExpanded(expanded === e.election_id ? null : e.election_id)}
          >
            {expanded === e.election_id ? "Hide Details" : "View Details"}
          </button>
        </div>
      ))}
    </div>
  );
}


// ============================================================
// ID DOCUMENT VIEWER — Smart viewer with JWT auth
// Handles: images (inline), PDF (new tab), DOC/DOCX (download)
// ============================================================
function IdDocumentViewer({ username, filePath }) {
  const [loading, setLoading] = useState(false);
  const [blobUrl, setBlobUrl] = useState(null);
  const [fileType, setFileType] = useState(null);
  const [shown, setShown] = useState(false);

  const ext = filePath ? filePath.split('.').pop().toLowerCase() : '';

  const isImage = ['jpg', 'jpeg', 'png'].includes(ext);
  const isPdf = ext === 'pdf';
  const isWord = ['doc', 'docx'].includes(ext);

  const handleView = async () => {
    if (shown) { setShown(false); setBlobUrl(null); return; }

    setLoading(true);
    try {
      const token = localStorage.getItem("admin_token");
      const res = await fetch(
        `http://localhost:5000/api/admin/users/id-image/${username}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );

      if (!res.ok) throw new Error("Failed to fetch document.");

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);

      if (isWord) {
        // For Word docs trigger download directly
        const a = document.createElement('a');
        a.href = url;
        a.download = `${username}_id.${ext}`;
        a.click();
        URL.revokeObjectURL(url);
        setLoading(false);
        return;
      }

      if (isPdf) {
        // Open PDF in new tab
        window.open(url, '_blank');
        setLoading(false);
        return;
      }

      // For images show inline
      setBlobUrl(url);
      setFileType(ext);
      setShown(true);

    } catch (err) {
      console.error("Document fetch error:", err);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div>
      <button className="secondary-btn btn-sm" onClick={handleView} disabled={loading}>
        {loading ? "Loading..." : shown ? "Hide Document" : isWord ? "Download Document" : "View Document"}
      </button>

      {isWord && (
        <p style={{ color: "var(--text-muted)", fontSize: "0.78rem", marginTop: "6px" }}>
          Word document — will download to your device.
        </p>
      )}

      {isPdf && (
        <p style={{ color: "var(--text-muted)", fontSize: "0.78rem", marginTop: "6px" }}>
          PDF document — will open in a new tab.
        </p>
      )}

      {shown && blobUrl && isImage && (
        <div className="id-image-container" style={{ marginTop: "12px" }}>
          <img src={blobUrl} alt="ID Document" className="id-image-display" />
        </div>
      )}
    </div>
  );
}


// ============================================================
// TAB 2 — Voter Verification
// ============================================================
function VoterVerification() {
  const [users, setUsers] = useState([]);
  const [filter, setFilter] = useState("pending");
  const [selected, setSelected] = useState(null);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const fetchUsers = useCallback(async () => {
    try {
      const res = await adminFetch(`${API}/users`);
      const data = await res.json();
      setUsers(data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  const filtered = users.filter(u => u.verification_status === filter);

  const pendingCount = users.filter(u =>
    u.verification_status === "pending" || u.verification_status === "reupload_required"
  ).length;

  const handleAction = async (action) => {
    if ((action === "reject" || action === "reupload") && !reason.trim()) {
      setError("A reason is required for this action.");
      return;
    }

    setActionLoading(true);
    setError("");

    const endpoints = {
      verify: `${API}/users/verify/${selected.username}`,
      reject: `${API}/users/reject/${selected.username}`,
      reupload: `${API}/users/reupload/${selected.username}`,
    };

    try {
      const res = await adminFetch(endpoints[action], {
        method: "POST",
        body: JSON.stringify({ reason: reason.trim() }),
      });

      const data = await res.json();
      if (!res.ok) { setError(data.message); return; }

      setSuccess(data.message);
      setSelected(null);
      setReason("");
      fetchUsers();
    } catch (err) {
      setError("Server error. Please try again.");
    } finally {
      setActionLoading(false);
    }
  };

  const maskId = (idNumber) => {
    if (!idNumber) return "—";
    return idNumber.slice(-4).padStart(idNumber.length, "X");
  };

  if (loading) return <div className="tab-loading">Loading voter requests...</div>;

  return (
    <div className="tab-content">
      <div className="tab-header">
        <h2 className="tab-title">
          Voter Verification
          {pendingCount > 0 && (
            <span className="pending-badge">{pendingCount}</span>
          )}
        </h2>
      </div>

      {error && <div className="error-banner">{error}</div>}
      {success && <div className="success-banner">{success}</div>}

      {/* Filter Tabs */}
      <div className="filter-tabs">
        {["pending", "reupload_required", "incomplete", "verified", "rejected"].map(status => (
          <button
            key={status}
            className={`filter-tab ${filter === status ? "filter-tab--active" : ""}`}
            onClick={() => { setFilter(status); setSelected(null); setError(""); setSuccess(""); }}
          >
            {status === "reupload_required" ? "Re-upload" : status.charAt(0).toUpperCase() + status.slice(1)}
            <span className="filter-count">
              {users.filter(u => u.verification_status === status).length}
            </span>
          </button>
        ))}
      </div>

      <div className="verification-layout">
        {/* User List */}
        <div className="user-list">
          {filtered.length === 0 ? (
            <div className="empty-state">No users with this status.</div>
          ) : (
            filtered.map(user => (
              <div
                key={user.username}
                className={`user-list-item ${selected?.username === user.username ? "user-list-item--active" : ""}`}
                onClick={() => { setSelected(user); setReason(""); setError(""); setSuccess(""); }}
              >
                <div>
                  <div className="user-list-name">{user.full_name || user.username}</div>
                  <div className="user-list-meta">@{user.username}</div>
                </div>
                <StatusBadge status={user.verification_status} />
              </div>
            ))
          )}
        </div>

        {/* User Detail Panel */}
        {selected ? (
          <div className="user-detail-panel">
            <h3 className="card-subtitle">{selected.full_name}</h3>
            <StatusBadge status={selected.verification_status} />

            <div className="detail-grid">
              <div className="detail-item">
                <span className="detail-label">Username</span>
                <span className="detail-value">@{selected.username}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Date of Birth</span>
                <span className="detail-value">
                  {selected.dob ? new Date(selected.dob).toLocaleDateString() : "—"}
                </span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Email</span>
                <span className="detail-value">{selected.email || "—"}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Phone</span>
                <span className="detail-value">{selected.phone || "—"}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">ID Type</span>
                <span className="detail-value">{selected.id_type || "Not uploaded"}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">ID Number</span>
                <span className="detail-value">{maskId(selected.id_number)}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Registered On</span>
                <span className="detail-value">{formatDateTime(selected.created_at)}</span>
              </div>
              <div className="detail-item">
                <span className="detail-label">Last Login</span>
                <span className="detail-value">{formatDateTime(selected.last_login)}</span>
              </div>
            </div>

            {/* ID Document — smart viewer with JWT auth */}
            {selected.id_image_path ? (
              <div style={{ marginTop: "16px" }}>
                <IdDocumentViewer username={selected.username} filePath={selected.id_image_path} />
              </div>
            ) : (
              <p className="auth-link-text" style={{ marginTop: "12px" }}>
                No ID document uploaded yet.
              </p>
            )}

            {/* Admin Actions */}
            {selected.verification_status !== "verified" &&
             selected.verification_status !== "rejected" && (
              <div className="action-panel">
                <p className="field-label" style={{ marginBottom: "10px" }}>Admin Action</p>

                <div className="action-buttons-row">
                  <button
                    className="verify-btn"
                    onClick={() => handleAction("verify")}
                    disabled={actionLoading || !selected.id_image_path}
                  >
                    Verify
                  </button>
                  <button
                    className="reupload-btn"
                    onClick={() => handleAction("reupload")}
                    disabled={actionLoading}
                  >
                    Request Re-upload
                  </button>
                  <button
                    className="reject-action-btn"
                    onClick={() => handleAction("reject")}
                    disabled={actionLoading}
                  >
                    Reject
                  </button>
                </div>

                <div className="form-group" style={{ marginTop: "12px" }}>
                  <label className="field-label">Reason (required for Re-upload and Reject)</label>
                  <textarea
                    className="input-field textarea-field"
                    placeholder="Enter reason..."
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    rows={3}
                  />
                </div>
              </div>
            )}

            {selected.verification_status === "verified" && (
              <div className="success-banner" style={{ marginTop: "16px" }}>
                This voter has been verified and can participate in elections.
              </div>
            )}

            {selected.verification_status === "rejected" && (
              <div className="error-banner" style={{ marginTop: "16px" }}>
                This voter has been permanently rejected.
                {selected.rejection_reason && (
                  <div style={{ marginTop: "6px" }}>
                    Reason: {selected.rejection_reason}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="user-detail-panel empty-state">
            Select a voter from the list to review their details.
          </div>
        )}
      </div>
    </div>
  );
}


// ============================================================
// TAB 3 — Audit Log
// ============================================================
function AuditLog() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");

  useEffect(() => {
    const fetchLogs = async () => {
      try {
        const res = await adminFetch(`${API}/audit-log`);
        const data = await res.json();
        setLogs(data);
      } catch (err) {
        console.error(err);
      } finally {
        setLoading(false);
      }
    };
    fetchLogs();
  }, []);

  const filtered = logs
    .filter(log =>
      log.user_id?.toLowerCase().includes(search.toLowerCase()) ||
      log.action?.toLowerCase().includes(search.toLowerCase())
    )
    .sort((a, b) => b.id - a.id);

  if (loading) return <div className="tab-loading">Loading audit log...</div>;

  return (
    <div className="tab-content">
      <div className="tab-header">
        <h2 className="tab-title">Audit Log</h2>
        <span className="field-label">{logs.length} entries</span>
      </div>

      <div className="form-group" style={{ maxWidth: "350px", marginBottom: "20px" }}>
        <input
          className="input-field"
          placeholder="Search by user or action..."
          value={search}
          onChange={e => setSearch(e.target.value)}
        />
      </div>

      <div className="audit-table-container">
        <table className="audit-table">
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>User</th>
              <th>Action</th>
              <th>Election</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="empty-state">No log entries found.</td>
              </tr>
            ) : (
              filtered.map(log => (
                <tr key={log.id}>
                  <td className="log-timestamp">{formatDateTime(log.timestamp)}</td>
                  <td className="log-user">@{log.user_id}</td>
                  <td className="log-action">{log.action}</td>
                  <td className="log-election">{log.election_title || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}


// ============================================================
// TAB 4 — Integrity Check
// FIX 6: Now renders per-election chain results independently
// ============================================================
function IntegrityCheck() {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);

  const runScan = async () => {
    setLoading(true);
    setResult(null);
    try {
      const res = await adminFetch(`${API}/integrity-check`);
      const data = await res.json();
      setResult(data);
    } catch (err) {
      setResult({ overall_secure: false, message: "Scan failed. Server error.", elections: [] });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="tab-content">
      <div className="tab-header">
        <h2 className="tab-title">Integrity Check</h2>
      </div>

      <div className="admin-card">
        <p className="auth-link-text" style={{ marginBottom: "20px" }}>
          Runs a full cryptographic scan of the vote chain per election. Recomputes every
          SHA-256 hash and verifies chain linkage independently for each election.
          Any modification to vote data will be detected here.
        </p>

        <button
          className="primary-btn"
          onClick={runScan}
          disabled={loading}
          style={{ maxWidth: "250px" }}
        >
          {loading ? "Scanning..." : "Run Integrity Scan"}
        </button>

        {result && (
          <div style={{ marginTop: "24px" }}>

            {/* Overall Result Banner */}
            <div className={`integrity-result ${result.overall_secure ? "integrity-secure" : "integrity-compromised"}`}>
              <div className="integrity-result-header">
                {result.overall_secure ? "SECURE" : "COMPROMISED"}
              </div>
              <p className="integrity-message">{result.message}</p>
              {result.total_votes > 0 && (
                <p className="field-label" style={{ marginTop: "8px" }}>
                  Total votes scanned: {result.total_votes}
                </p>
              )}
            </div>

            {/* Per-Election Results */}
            {result.elections?.length > 0 && (
              <div style={{ marginTop: "20px" }}>
                <p className="field-label" style={{ marginBottom: "12px" }}>
                  Election Chain Details
                </p>

                {result.elections.map((election, idx) => (
                  <div
                    key={idx}
                    className={`integrity-result ${election.secure ? "integrity-secure" : "integrity-compromised"}`}
                    style={{ marginBottom: "12px" }}
                  >
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "8px" }}>
                      <strong>{election.election_title}</strong>
                      <span className={`election-status-badge ${election.secure ? "status-active" : "status-ended"}`}>
                        {election.secure ? "SECURE" : "COMPROMISED"}
                      </span>
                    </div>

                    <p className="integrity-message">{election.message}</p>

                    {/* Tamper detail */}
                    {!election.secure && election.tampered_at && (
                      <div className="tamper-detail" style={{ marginTop: "10px" }}>
                        <p><strong>Tampered at Vote ID:</strong> {election.tampered_at.vote_id}</p>
                        <p><strong>Type:</strong> {election.tampered_at.type}</p>
                        <p><strong>Details:</strong> {election.tampered_at.message}</p>
                        {election.tampered_at.original_hash && (
                          <p><strong>Original Hash:</strong> {election.tampered_at.original_hash}</p>
                        )}
                        {election.tampered_at.recomputed_hash && (
                          <p><strong>Recomputed Hash:</strong> {election.tampered_at.recomputed_hash}</p>
                        )}
                      </div>
                    )}

                    {/* Verified chain links */}
                    {election.secure && election.verified_links?.length > 0 && (
                      <div className="verified-chain" style={{ marginTop: "10px" }}>
                        <div className="chain-list">
                          {election.verified_links.map(link => (
                            <div key={link.vote_id} className="chain-item">
                              <span className="chain-id">Link {link.vote_id}</span>
                              <span className="chain-hash">{link.hash_preview}</span>
                              <span className="chain-status">Verified</span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}


// ============================================================
// ADMIN DASHBOARD — Main Component
// ============================================================
function AdminDashboard({ onLogout }) {
  const [activeTab, setActiveTab] = useState("election");
  const adminUsername = localStorage.getItem("admin_username");

  const tabs = [
    { id: "election", label: "Election Control" },
    { id: "verification", label: "Voter Verification" },
    { id: "audit", label: "Audit Log" },
    { id: "integrity", label: "Integrity Check" },
  ];

  const handleLogout = () => {
    localStorage.removeItem("admin_token");
    localStorage.removeItem("admin_username");
    onLogout();
  };

  return (
    <div>
      {/* Admin Navbar */}
      <div className="navbar admin-navbar">
        <div className="brand-title">SecureVote — Admin Panel</div>
        <div style={{ display: "flex", alignItems: "center", gap: "15px" }}>
          <span className="nav-user">@{adminUsername}</span>
          <button className="danger-btn" onClick={handleLogout}>
            Logout
          </button>
        </div>
      </div>

      {/* Tab Navigation */}
      <div className="admin-tab-nav">
        {tabs.map(tab => (
          <button
            key={tab.id}
            className={`admin-tab-btn ${activeTab === tab.id ? "admin-tab-btn--active" : ""}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="admin-body">
        {activeTab === "election" && <ElectionControl />}
        {activeTab === "verification" && <VoterVerification />}
        {activeTab === "audit" && <AuditLog />}
        {activeTab === "integrity" && <IntegrityCheck />}
      </div>
    </div>
  );
}

export default AdminDashboard;

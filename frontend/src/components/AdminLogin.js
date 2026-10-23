import { useState } from "react";
import "../index.css";

function AdminLogin({ onAdminLogin, onBackToUser }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = async () => {
    if (!username || !password) {
      setError("Username and password are required.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch("http://localhost:5000/api/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.message);
        return;
      }

      // Store admin token separately from user session
      localStorage.setItem("admin_token", data.token);
      localStorage.setItem("admin_username", data.username);

      onAdminLogin(data.token);

    } catch (err) {
      console.error("Admin Login Error:", err);
      setError("Server error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === "Enter") handleLogin();
  };

  return (
    <div className="auth-container">
      <div className="glass-panel">

        {/* Header */}
        <div style={{ textAlign: "center", marginBottom: "30px" }}>
          <div className="admin-login-icon">
            &#9646;&#9646;
          </div>
          <h2 className="auth-title" style={{ marginBottom: "6px" }}>
            Administration Panel
          </h2>
          <p style={{ color: "var(--text-muted)", fontSize: "0.9rem" }}>
            Restricted access. Authorized personnel only.
          </p>
        </div>

        {error && <div className="error-banner">{error}</div>}

        <div className="form-group">
          <label className="field-label">Admin Username</label>
          <input
            placeholder="Enter admin username"
            value={username}
            onChange={(e) => { setUsername(e.target.value); setError(""); }}
            onKeyDown={handleKeyDown}
            className="input-field"
            autoComplete="off"
          />
        </div>

        <div className="form-group">
          <label className="field-label">Password</label>
          <input
            type="password"
            placeholder="Enter admin password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setError(""); }}
            onKeyDown={handleKeyDown}
            className="input-field"
          />
        </div>

        <button
          onClick={handleLogin}
          className="primary-btn"
          disabled={loading}
          style={{ marginTop: "10px" }}
        >
          {loading ? "Authenticating..." : "Sign In as Administrator"}
        </button>

        <p className="auth-link-text" style={{ marginTop: "20px" }}>
          <span
            onClick={onBackToUser}
            className="auth-link"
          >
            Back to Voter Login
          </span>
        </p>

      </div>
    </div>
  );
}

export default AdminLogin;

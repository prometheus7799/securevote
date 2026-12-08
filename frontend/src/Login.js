import { useState } from "react";
import "./index.css";

function Login({ setUser, setShowRegister }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");

  const handleLogin = async () => {
    try {
      const res = await fetch("http://localhost:5000/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();

      if (!res.ok) {
        alert(data.message);
        return;
      }

      // Voter JWT; App.js sends it as "Authorization: Bearer <token>"
      localStorage.setItem("voter_token", data.token);
      localStorage.setItem("user_id", data.user.username);
      setUser(data.user.username);
    } catch (err) {
      console.error("Login error:", err);
      alert("Server error occurred!");
    }
  };

  return (
    <div className="auth-container">
      <div className="glass-panel">
        <h2 className="auth-title">Welcome Back</h2>

        <input
          placeholder="Username"
          onChange={(e) => setUsername(e.target.value)}
          className="input-field"
        />

        <input
          type="password"
          placeholder="Password"
          onChange={(e) => setPassword(e.target.value)}
          className="input-field"
        />

        <button onClick={handleLogin} className="primary-btn">
          Sign In
        </button>

        <p className="auth-link-text">
          New user?{" "}
          <span onClick={() => setShowRegister(true)} className="auth-link">
            Create an account
          </span>
        </p>
      </div>
    </div>
  );
}

export default Login;
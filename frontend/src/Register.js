import { useState } from "react";
import "./index.css";

function Register({ setUser, setShowRegister }) {
  const [formData, setFormData] = useState({
    username: "",
    password: "",
    confirmPassword: "",
    full_name: "",
    dob: "",
    email: "",
    phone: "",
  });

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
    setError("");
  };

  const validate = () => {
    const { username, password, confirmPassword, full_name, dob, email, phone } = formData;

    if (!username || !password || !confirmPassword || !full_name || !dob || !email || !phone) {
      return "All fields are required.";
    }

    // Same rule as the server (authService.registerUser)
    if (!/^[a-z0-9_]{3,30}$/.test(username)) {
      return "Username must be 3-30 characters: lowercase letters, digits or underscores.";
    }

    if (password.length < 6) {
      return "Password must be at least 6 characters.";
    }

    if (password !== confirmPassword) {
      return "Passwords do not match.";
    }

    const age = new Date().getFullYear() - new Date(dob).getFullYear();
    if (age < 18) {
      return "You must be 18 or older to register.";
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email)) {
      return "Please enter a valid email address.";
    }

    const phoneRegex = /^[0-9]{10,15}$/;
    if (!phoneRegex.test(phone)) {
      return "Please enter a valid phone number (10-15 digits).";
    }

    return null;
  };

  const handleRegister = async () => {
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setLoading(true);

    try {
      const res = await fetch("http://localhost:5000/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          username: formData.username,
          password: formData.password,
          full_name: formData.full_name,
          dob: formData.dob,
          email: formData.email,
          phone: formData.phone,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.message);
        return;
      }

      // Registration returns a voter token, so the user is logged in straight away
      localStorage.setItem("voter_token", data.token);
      localStorage.setItem("user_id", data.user.username);
      setUser(data.user.username);

    } catch (err) {
      console.error("Register Error:", err);
      setError("Server error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-container">
      <div className="glass-panel" style={{ maxWidth: "500px" }}>
        <h2 className="auth-title">Create Account</h2>

        {error && (
          <div className="error-banner">
            {error}
          </div>
        )}

        <div className="form-row">
          <div className="form-group">
            <label className="field-label">Full Name</label>
            <input
              name="full_name"
              placeholder="Your full name"
              onChange={handleChange}
              className="input-field"
            />
          </div>
        </div>

        <div className="form-group">
          <label className="field-label">Username</label>
          <input
            name="username"
            placeholder="3-30 chars: a-z, 0-9, _"
            onChange={handleChange}
            className="input-field"
          />
        </div>

        <div className="form-row-two">
          <div className="form-group">
            <label className="field-label">Password</label>
            <input
              type="password"
              name="password"
              placeholder="Min 6 characters"
              onChange={handleChange}
              className="input-field"
            />
          </div>
          <div className="form-group">
            <label className="field-label">Confirm Password</label>
            <input
              type="password"
              name="confirmPassword"
              placeholder="Re-enter password"
              onChange={handleChange}
              className="input-field"
            />
          </div>
        </div>

        <div className="form-group">
          <label className="field-label">Date of Birth</label>
          <input
            type="date"
            name="dob"
            onChange={handleChange}
            className="input-field"
          />
        </div>

        <div className="form-group">
          <label className="field-label">Email Address</label>
          <input
            type="email"
            name="email"
            placeholder="your@email.com"
            onChange={handleChange}
            className="input-field"
          />
        </div>

        <div className="form-group">
          <label className="field-label">Phone Number</label>
          <input
            type="tel"
            name="phone"
            placeholder="10-15 digit number"
            onChange={handleChange}
            className="input-field"
          />
        </div>

        <button
          onClick={handleRegister}
          className="primary-btn"
          disabled={loading}
          style={{ marginTop: "10px" }}
        >
          {loading ? "Creating Account..." : "Register"}
        </button>

        <p className="auth-link-text">
          Already have an account?{" "}
          <span onClick={() => setShowRegister(false)} className="auth-link">
            Sign In
          </span>
        </p>
      </div>
    </div>
  );
}

export default Register;

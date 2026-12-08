import { useState } from "react";
import "../index.css";

const ID_TYPES = [
  "Aadhar Card",
  "PAN Card",
  "Passport",
  "Driving License",
  "Voter ID Card",
  "Student ID",
  "Employee ID",
  "Other",
];

function ProfileCompletion({ onComplete, verificationStatus, rejectionReason, onCancel }) {
  const [idType, setIdType] = useState("");
  const [idNumber, setIdNumber] = useState("");
  const [idImage, setIdImage] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  const isReupload = verificationStatus === "reupload_required";

  const getFileLabel = () => {
    if (!idImage) return "Click to upload JPG, PNG, PDF, DOC or DOCX (max 10MB)";
    return idImage.name;
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ];

    const allowedExts = /\.(jpg|jpeg|png|pdf|doc|docx)$/i;

    if (!allowedTypes.includes(file.type) || !allowedExts.test(file.name)) {
      setError("Only JPG, PNG, PDF, DOC, and DOCX files are allowed.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError("File size must be under 10MB.");
      return;
    }

    setIdImage(file);
    setError("");
  };

  const handleSubmit = async () => {
    if (!idType) { setError("Please select an ID type."); return; }
    if (!idNumber.trim()) { setError("Please enter your ID number."); return; }
    if (!idImage) { setError("Please upload your ID document."); return; }

    setLoading(true);
    setError("");

    try {
      // No username field: the server takes the user from the token
      const formData = new FormData();
      formData.append("id_type", idType);
      formData.append("id_number", idNumber.trim());
      formData.append("id_image", idImage);

      const res = await fetch("http://localhost:5000/api/auth/upload-id", {
        method: "POST",
        headers: { Authorization: `Bearer ${localStorage.getItem("voter_token")}` },
        body: formData,
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.message || data.error || "Upload failed.");
        return;
      }

      setSuccess(true);
      setTimeout(() => onComplete("pending"), 2000);

    } catch (err) {
      console.error("Upload Error:", err);
      setError("Server error. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <div className="auth-container">
        <div className="glass-panel text-center">
          <div className="status-icon status-icon--success">&#10003;</div>
          <h2 style={{ marginBottom: "12px" }}>Document Submitted</h2>
          <p className="auth-link-text">
            Your ID document has been submitted. Your account is pending admin verification.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-container">
      <div className="glass-panel" style={{ maxWidth: "500px" }}>

        {/* Header */}
        <h2 className="auth-title">
          {isReupload ? "Re-upload Required" : "Complete Your Profile"}
        </h2>

        {/* Reupload reason */}
        {isReupload && rejectionReason && (
          <div className="reupload-banner">
            <strong>Admin Note:</strong> {rejectionReason}
          </div>
        )}

        {!isReupload && (
          <p className="auth-link-text" style={{ marginBottom: "25px", marginTop: "-10px" }}>
            Submit a valid identity document for admin verification to participate in elections.
          </p>
        )}

        {error && <div className="error-banner">{error}</div>}

        {/* ID Type */}
        <div className="form-group">
          <label className="field-label">ID Type</label>
          <select
            value={idType}
            onChange={e => { setIdType(e.target.value); setError(""); }}
            className="input-field"
          >
            <option value="">Select ID type</option>
            {ID_TYPES.map(type => (
              <option key={type} value={type}>{type}</option>
            ))}
          </select>
        </div>

        {/* ID Number */}
        <div className="form-group">
          <label className="field-label">ID Number</label>
          <input
            type="text"
            placeholder="Enter your ID number"
            value={idNumber}
            onChange={e => { setIdNumber(e.target.value); setError(""); }}
            className="input-field"
          />
        </div>

        {/* File Upload */}
        <div className="form-group">
          <label className="field-label">ID Document</label>
          <div className="file-upload-area">
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,.doc,.docx"
              onChange={handleFileChange}
              className="file-input"
              id="id-upload"
            />
            <label htmlFor="id-upload" className="file-upload-label">
              {getFileLabel()}
            </label>
          </div>
          <p style={{ color: "var(--text-muted)", fontSize: "0.78rem", marginTop: "-12px" }}>
            Accepted: JPG, PNG, PDF, DOC, DOCX — Max 10MB
          </p>
        </div>

        {/* Submit */}
        <button
          onClick={handleSubmit}
          className="primary-btn"
          disabled={loading}
          style={{ marginTop: "10px" }}
        >
          {loading ? "Uploading..." : isReupload ? "Re-submit Document" : "Submit for Verification"}
        </button>

        {/* Cancel — only shown if not a forced reupload */}
        {onCancel && (
          <button
            onClick={onCancel}
            className="secondary-btn"
            style={{ width: "100%", marginTop: "12px" }}
          >
            Do This Later
          </button>
        )}

        <p className="auth-link-text" style={{ fontSize: "0.8rem", marginTop: "15px" }}>
          Your document is reviewed only by the election administrator and is not shared with anyone else.
        </p>
      </div>
    </div>
  );
}

export default ProfileCompletion;

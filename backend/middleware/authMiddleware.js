const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

// ============================================================
// Middleware Pattern:
// This function is written once and applied to every
// protected admin route. No token logic is repeated anywhere.
// ============================================================

const verifyAdminToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];

    if (!authHeader) {
        return res.status(401).json({ message: "Access denied. No token provided." });
    }

    // Expected format: "Bearer <token>"
    const token = authHeader.split(' ')[1];

    if (!token) {
        return res.status(401).json({ message: "Access denied. Malformed token." });
    }

    try {
        const decoded = jwt.verify(token, JWT_SECRET);

        // Confirm it is an admin token, not a user token
        if (decoded.role !== 'admin') {
            return res.status(403).json({ message: "Forbidden. Admin access only." });
        }

        req.admin = decoded;
        next();

    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({ message: "Session expired. Please log in again." });
        }
        return res.status(401).json({ message: "Invalid token." });
    }
};

module.exports = { verifyAdminToken, JWT_SECRET };

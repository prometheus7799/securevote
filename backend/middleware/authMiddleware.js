const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET;

// ============================================================
// Middleware Pattern:
// Token checking is written once here and applied to every
// protected route. No token logic is repeated anywhere.
//
// Admin tokens: { username, role: 'admin' }      -> req.admin
// Voter tokens: { sub: username, role: 'voter' } -> req.user
// ============================================================

const verifyRoleToken = (role, reqKey, forbiddenMessage) => (req, res, next) => {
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
        const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });

        // Admin and voter tokens share the secret, so the role decides access
        if (decoded.role !== role) {
            return res.status(403).json({ message: forbiddenMessage });
        }

        req[reqKey] = decoded;
        next();

    } catch (err) {
        if (err.name === 'TokenExpiredError') {
            return res.status(401).json({ message: "Session expired. Please log in again." });
        }
        return res.status(401).json({ message: "Invalid token." });
    }
};

const verifyAdminToken = verifyRoleToken('admin', 'admin', "Forbidden. Admin access only.");

// The voter's identity is req.user.sub. Routes must never take it
// from the request body or the URL.
const verifyVoterToken = verifyRoleToken('voter', 'user', "Forbidden. Voter access only.");

// For voter routes with a :username segment: the URL must name the
// logged-in voter. Use after verifyVoterToken.
const requireSelf = (req, res, next) => {
    if (req.params.username !== req.user.sub) {
        return res.status(403).json({ message: "Forbidden. You can only access your own account." });
    }
    next();
};

module.exports = { verifyAdminToken, verifyVoterToken, requireSelf, JWT_SECRET };

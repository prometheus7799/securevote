const express = require('express');
const cors = require('cors');

const { corsOrigins } = require('./config/cors');
const voteRoutes = require('./routes/voteRoutes');
const authRoutes = require('./routes/authRoutes');
const adminRoutes = require('./routes/adminRoutes');

// ============================================================
// The Express application, without a listening server.
//
// server.js wraps it in an HTTP server with Socket.IO and the
// election scheduler; the tests start it on a free port. Keeping
// the two apart is what makes the API testable end to end.
// ============================================================
const createApp = () => {
    const app = express();

    app.use(cors({ origin: corsOrigins }));
    app.use(express.json());
    // No static route for uploads/: voter ID documents are served only
    // through the admin-authenticated GET /api/admin/users/id-image/:username

    app.use('/api/vote', voteRoutes);
    app.use('/api/auth', authRoutes);
    app.use('/api/admin', adminRoutes);

    app.get('/', (req, res) => {
        res.send("SecureVote Backend Running.");
    });

    return app;
};

module.exports = { createApp };

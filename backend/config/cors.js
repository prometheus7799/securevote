require('dotenv').config();

// ============================================================
// CORS allow-list, shared by Express and Socket.IO
//
// A browser sends an Origin header with cross-site requests and
// refuses to hand the response to the page unless the server
// answers with a matching Access-Control-Allow-Origin. Only the
// origins listed here get that answer, so another website open
// in the voter's browser cannot call this API with their token.
//
// CORS_ORIGINS is a comma-separated list; the default is the
// React dev server. Requests without an Origin header (curl,
// server-to-server) are not affected: CORS is a browser rule,
// and authentication is what protects the API itself.
// ============================================================
const corsOrigins = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);

module.exports = { corsOrigins };

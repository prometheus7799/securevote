// ============================================================
// Login rate limiter
//
// Slows down password guessing. After MAX_FAILURES failed logins
// (status 401) for the same username from the same IP address
// within WINDOW_MS, further attempts get 429 Too Many Requests
// until the window ends. A successful login clears the count.
//
// Keyed by IP + username, so one attacker cannot lock every
// account from one address, and a voter typing a wrong password
// does not block other voters behind the same college network.
//
// The counts live in this process's memory: they reset when the
// server restarts and are not shared between several servers.
// Running more than one server would need a shared store such
// as Redis.
// ============================================================
const WINDOW_MS = 15 * 60 * 1000;   // 15 minutes
const MAX_FAILURES = 5;
const SWEEP_ABOVE = 10000;          // drop expired entries when the map grows past this

const createLoginLimiter = ({ windowMs = WINDOW_MS, maxFailures = MAX_FAILURES, now = Date.now } = {}) => {
    const failures = new Map();     // key -> { count, resetAt }

    return (req, res, next) => {
        const t = now();
        const key = `${req.ip}|${String(req.body?.username || '').toLowerCase()}`;

        const entry = failures.get(key);
        if (entry && entry.resetAt <= t) {
            failures.delete(key);
        } else if (entry && entry.count >= maxFailures) {
            res.set('Retry-After', String(Math.ceil((entry.resetAt - t) / 1000)));
            return res.status(429).json({ message: "Too many failed login attempts. Try again later." });
        }

        if (failures.size > SWEEP_ABOVE) {
            for (const [k, v] of failures) {
                if (v.resetAt <= t) failures.delete(k);
            }
        }

        // Count the attempt once the route has answered
        res.on('finish', () => {
            if (res.statusCode === 401) {
                const current = failures.get(key) || { count: 0, resetAt: now() + windowMs };
                current.count += 1;
                failures.set(key, current);
            } else if (res.statusCode < 400) {
                failures.delete(key);
            }
        });

        next();
    };
};

module.exports = { createLoginLimiter, WINDOW_MS, MAX_FAILURES };

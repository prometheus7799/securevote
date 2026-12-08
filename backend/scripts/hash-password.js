// Prints a bcrypt hash for ADMIN_PASSWORD_HASH in .env.
// Usage: npm run hash-password -- "your admin password"
const bcrypt = require('bcrypt');

const password = process.argv[2];

if (!password) {
    console.error('Usage: npm run hash-password -- "your admin password"');
    process.exit(1);
}

console.log(bcrypt.hashSync(password, 10));

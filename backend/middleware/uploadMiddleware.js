const multer = require('multer');
const path = require('path');
const fs = require('fs');

// ============================================================
// Upload Middleware — Multer Configuration
// Supports: JPG, PNG, PDF, DOC, DOCX
// Max size: 10MB
// ============================================================

const uploadDir = path.join(__dirname, '..', 'uploads', 'voter-ids');
if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },
    filename: (req, file, cb) => {
        const username = req.body.username || 'unknown';
        const timestamp = Date.now();
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `${username}_${timestamp}${ext}`);
    }
});

const fileFilter = (req, file, cb) => {
    const allowedMimes = [
        'image/jpeg',
        'image/png',
        'application/pdf',
        'application/msword',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ];

    const allowedExts = /\.(jpg|jpeg|png|pdf|doc|docx)$/i;
    const extValid = allowedExts.test(path.extname(file.originalname));
    const mimeValid = allowedMimes.includes(file.mimetype);

    if (extValid && mimeValid) {
        cb(null, true);
    } else {
        cb(new Error('Only JPG, PNG, PDF, DOC, and DOCX files are allowed.'), false);
    }
};

const upload = multer({
    storage,
    fileFilter,
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB
});

const getRelativePath = (absolutePath) => {
    return path.relative(path.join(__dirname, '..'), absolutePath);
};

module.exports = { upload, getRelativePath };

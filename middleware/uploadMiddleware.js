const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('../config/env');

fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });

const ALLOWED_MIME_TYPES = new Set(['image/png', 'image/jpeg']);
const ALLOWED_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg']);

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    fs.mkdirSync(env.UPLOAD_DIR, { recursive: true });
    cb(null, env.UPLOAD_DIR);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ext === '.jpeg' ? '.jpg' : ext;
    const uniqueName = `${Date.now()}-${crypto.randomUUID()}${safeExt}`;
    cb(null, uniqueName);
  },
});

function fileFilter(_req, file, cb) {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = (file.mimetype || '').toLowerCase();

  if (!ALLOWED_MIME_TYPES.has(mime) || !ALLOWED_EXTENSIONS.has(ext)) {
    const err = new Error('Only PNG and JPG/JPEG image files are allowed.');
    err.statusCode = 400;
    return cb(err, false);
  }

  return cb(null, true);
}

const uploadAttachment = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: env.MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

/**
 * Verifies the uploaded file's magic bytes match PNG or JPEG signatures
 * and extracts pixel dimensions when present.
 * @param {string} filePath
 * @returns {{ valid: boolean, detectedMime: string|null, width: number|null, height: number|null }}
 */
function inspectImageBuffer(filePath) {
  const buffer = fs.readFileSync(filePath);
  if (buffer.length < 24) {
    return { valid: false, detectedMime: null, width: null, height: null };
  }

  // PNG signature: 89 50 4E 47 0D 0A 1A 0A
  const isPng =
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a;

  if (isPng) {
    const width = buffer.readUInt32BE(16);
    const height = buffer.readUInt32BE(20);
    return { valid: true, detectedMime: 'image/png', width, height };
  }

  // JPEG signature: FF D8 FF
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (isJpeg) {
    let offset = 2;
    let width = null;
    let height = null;

    while (offset + 8 < buffer.length) {
      if (buffer[offset] !== 0xff) break;
      const marker = buffer[offset + 1];
      // Skip padding FF bytes
      if (marker === 0xff) {
        offset += 1;
        continue;
      }
      // Standalone markers (SOI, EOI, RSTn, TEM)
      if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2;
        continue;
      }
      const segmentLength = buffer.readUInt16BE(offset + 2);
      // SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15
      const isSof =
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf);

      if (isSof && offset + 8 < buffer.length) {
        height = buffer.readUInt16BE(offset + 5);
        width = buffer.readUInt16BE(offset + 7);
        break;
      }

      if (segmentLength < 2) break;
      offset += 2 + segmentLength;
    }

    return { valid: true, detectedMime: 'image/jpeg', width, height };
  }

  return { valid: false, detectedMime: null, width: null, height: null };
}

module.exports = {
  uploadAttachment,
  inspectImageBuffer,
};

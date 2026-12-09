const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '..', '.env') });

const NODE_ENV = process.env.NODE_ENV || 'development';
const JWT_SECRET =
  process.env.JWT_SECRET ||
  (NODE_ENV === 'production'
    ? ''
    : 'pulseworks_dev_secret_change_me_in_production_2026');

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET environment variable must be set in production.');
}

const maxFileSizeMb = Number(process.env.MAX_FILE_SIZE_MB) || 5;

const env = {
  PORT: Number(process.env.PORT) || 5000,
  NODE_ENV,
  IS_PROD: NODE_ENV === 'production',
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/pulseworks_ai',
  JWT_SECRET,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  COOKIE_NAME: process.env.COOKIE_NAME || 'pw_auth_token',
  CLIENT_URL: process.env.CLIENT_URL || 'http://localhost:5173',
  MAX_FILE_SIZE_BYTES: maxFileSizeMb * 1024 * 1024,
  MAX_FILE_SIZE_MB: maxFileSizeMb,
  GEMINI_API_KEY: (process.env.GEMINI_API_KEY || '').trim(),
  GEMINI_MODEL: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  UPLOAD_DIR: path.resolve(__dirname, '..', 'uploads', 'attachments'),
};

module.exports = env;

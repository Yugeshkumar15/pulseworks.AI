const mongoose = require('mongoose');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const TASK_STATUSES = ['todo', 'in_progress', 'in_review', 'done'];
const TASK_PRIORITIES = ['low', 'medium', 'high', 'urgent'];
const USER_ROLES = ['member', 'manager', 'admin'];
const AVATAR_COLORS = [
  '#4f46e5',
  '#0ea5e9',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#0f172a',
];

/**
 * Validates an email address format.
 * @param {string} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_REGEX.test(email.trim());
}

/**
 * Validates MongoDB ObjectId strings.
 * @param {string} id
 * @returns {boolean}
 */
function isValidObjectId(id) {
  return typeof id === 'string' && mongoose.Types.ObjectId.isValid(id);
}

/**
 * Normalizes a comma-separated or array tag input into clean unique lowercase/trimmed tags.
 * @param {string[]|string} tagsInput
 * @returns {string[]}
 */
function normalizeTags(tagsInput) {
  if (!tagsInput) return [];
  const rawList = Array.isArray(tagsInput)
    ? tagsInput
    : String(tagsInput).split(',');

  const seen = new Set();
  const result = [];

  for (const raw of rawList) {
    const cleaned = String(raw).trim().slice(0, 32);
    if (cleaned && !seen.has(cleaned.toLowerCase())) {
      seen.add(cleaned.toLowerCase());
      result.push(cleaned);
    }
    if (result.length >= 10) break;
  }

  return result;
}

/**
 * Escapes special RegExp characters in user search queries.
 * @param {string} input
 * @returns {string}
 */
function escapeRegex(input) {
  return String(input).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

module.exports = {
  TASK_STATUSES,
  TASK_PRIORITIES,
  USER_ROLES,
  AVATAR_COLORS,
  isValidEmail,
  isValidObjectId,
  normalizeTags,
  escapeRegex,
};

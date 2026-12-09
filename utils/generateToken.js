const jwt = require('jsonwebtoken');
const env = require('../config/env');

/**
 * Generates a signed JWT for the given user document or payload.
 * @param {{ _id: string, role: string }} user
 * @returns {string}
 */
function generateToken(user) {
  return jwt.sign(
    {
      id: user._id.toString(),
      role: user.role,
    },
    env.JWT_SECRET,
    { expiresIn: env.JWT_EXPIRES_IN }
  );
}

/**
 * Attaches the JWT as an HTTP-only cookie on the Express response.
 * @param {import('express').Response} res
 * @param {string} token
 */
function setAuthCookie(res, token) {
  res.cookie(env.COOKIE_NAME, token, {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: env.IS_PROD ? 'strict' : 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
    path: '/',
  });
}

/**
 * Clears the authentication cookie on logout.
 * @param {import('express').Response} res
 */
function clearAuthCookie(res) {
  res.clearCookie(env.COOKIE_NAME, {
    httpOnly: true,
    secure: env.IS_PROD,
    sameSite: env.IS_PROD ? 'strict' : 'lax',
    path: '/',
  });
}

module.exports = {
  generateToken,
  setAuthCookie,
  clearAuthCookie,
};

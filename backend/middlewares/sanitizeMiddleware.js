const { sanitizeValue, sanitizeObjectInPlace } = require("../utils/sanitize");

/**
 * Global Express middleware to sanitize req.body, req.query, and req.params
 * against XSS tags, control characters, and prototype pollution.
 */
function sanitizeMiddleware(req, res, next) {
  if (req.body && typeof req.body === "object") {
    req.body = sanitizeValue(req.body);
  }

  if (req.query && typeof req.query === "object") {
    sanitizeObjectInPlace(req.query);
  }

  if (req.params && typeof req.params === "object") {
    sanitizeObjectInPlace(req.params);
  }

  next();
}

module.exports = sanitizeMiddleware;

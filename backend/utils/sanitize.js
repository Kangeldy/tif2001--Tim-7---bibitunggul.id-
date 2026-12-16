const BLOCKED_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const DEFAULT_SKIP_KEYS = new Set([
  "password",
  "currentPassword",
  "newPassword",
  "confirmPassword",
]);

/**
 * Strip HTML/script/style tags and dangerous URI schemes from a string.
 */
function sanitizeString(value, { trim = true, stripTags = true } = {}) {
  if (typeof value !== "string") return value;

  // Remove null bytes and unsafe ASCII control characters (preserve \t, \n, \r)
  let cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");

  if (stripTags) {
    cleaned = cleaned
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, "")
      .replace(/<\s*(?:script|iframe|object|embed|svg)\b[^>]*/gi, "");
  }

  cleaned = cleaned
    .replace(/(?:javascript|vbscript|data\s*:\s*text\/html)\s*:/gi, "")
    .replace(/\bon[a-z]+\s*=/gi, "");

  return trim ? cleaned.trim() : cleaned;
}

/**
 * Sanitize search terms for PostgREST/SQL ILIKE filters.
 */
function sanitizeSearchPattern(value) {
  if (value === undefined || value === null) return "";
  return sanitizeString(String(value))
    .replace(/[,()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Recursively sanitize plain objects and arrays while skipping sensitive keys
 * like passwords and blocking prototype pollution keys.
 */
function sanitizeValue(value, options = {}) {
  const skipKeys = options.skipKeys || DEFAULT_SKIP_KEYS;

  if (typeof value === "string") {
    return sanitizeString(value, options);
  }

  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, options));
  }

  if (value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    const result = {};
    for (const key of Object.keys(value)) {
      if (BLOCKED_KEYS.has(key)) continue;
      if (skipKeys.has(key)) {
        result[key] = value[key];
      } else {
        result[key] = sanitizeValue(value[key], options);
      }
    }
    return result;
  }

  return value;
}

/**
 * Sanitize an object's properties in-place (required for Express 5 req.query / req.params).
 */
function sanitizeObjectInPlace(target, options = {}) {
  if (!target || typeof target !== "object") return;
  const skipKeys = options.skipKeys || DEFAULT_SKIP_KEYS;

  for (const key of Object.keys(target)) {
    if (BLOCKED_KEYS.has(key)) {
      delete target[key];
      continue;
    }
    if (!skipKeys.has(key)) {
      target[key] = sanitizeValue(target[key], options);
    }
  }
}

module.exports = {
  sanitizeString,
  sanitizeSearchPattern,
  sanitizeValue,
  sanitizeObjectInPlace,
};

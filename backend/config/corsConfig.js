const DEFAULT_DEV_ORIGINS = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://localhost:4173",
];

function normalizeOrigin(origin) {
  return String(origin || "").trim().replace(/\/+$/, "");
}

function getAllowedOrigins() {
  const envRaw = process.env.CORS_ORIGINS || process.env.FRONTEND_URL || "";
  const envOrigins = envRaw
    .split(",")
    .map(normalizeOrigin)
    .filter(Boolean);

  if (process.env.NODE_ENV === "production" && envOrigins.length > 0) {
    return envOrigins;
  }

  return Array.from(new Set([...DEFAULT_DEV_ORIGINS, ...envOrigins]));
}

function createCorsOptions(customOrigins) {
  return {
    origin(requestOrigin, callback) {
      // Allow non-browser clients (curl, Postman, server-to-server, Supertest)
      if (!requestOrigin) {
        return callback(null, true);
      }

      const allowedOrigins = customOrigins
        ? customOrigins.map(normalizeOrigin).filter(Boolean)
        : getAllowedOrigins();

      const normalizedRequest = normalizeOrigin(requestOrigin);
      if (allowedOrigins.includes("*") || allowedOrigins.includes(normalizedRequest)) {
        return callback(null, true);
      }

      const err = new Error(`Origin ${requestOrigin} tidak diizinkan oleh kebijakan CORS`);
      err.statusCode = 403;
      return callback(err);
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Accept", "X-Requested-With"],
    exposedHeaders: ["X-Total-Count"],
    maxAge: 86400,
    optionsSuccessStatus: 204,
  };
}

module.exports = {
  DEFAULT_DEV_ORIGINS,
  getAllowedOrigins,
  createCorsOptions,
  corsOptions: createCorsOptions(),
};

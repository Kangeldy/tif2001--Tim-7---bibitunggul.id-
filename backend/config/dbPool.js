const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const { Pool } = require("pg");

const CLOUD_SSL_HOST_PATTERNS = [
  "supabase.co",
  "pooler.supabase.com",
  "neon.tech",
  "render.com",
  "railway.app",
  "rds.amazonaws.com",
];

const TRANSIENT_ERROR_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EPIPE",
  "ENOTFOUND",
  "57P01", // admin_shutdown
  "57P02", // crash_shutdown
  "57P03", // cannot_connect_now
  "08001", // sqlclient_unable_to_establish_sqlconnection
  "08003", // connection_does_not_exist
  "08006", // connection_failure
]);

let singletonPool = null;

function parseIntWithMin(value, fallback, minValue) {
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < minValue) {
    return fallback;
  }
  return Math.floor(parsed);
}

function resolveConnectionString(env = process.env) {
  const candidates = [env.DATABASE_URL, env.POSTGRES_URL, env.DB_POOL_URL];
  for (const raw of candidates) {
    const trimmed = String(raw || "").trim();
    if (/^postgres(ql)?:\/\//i.test(trimmed)) {
      return trimmed;
    }
  }
  return null;
}

function isPoolConfigured(env = process.env) {
  return Boolean(resolveConnectionString(env) || String(env.DB_HOST || "").trim());
}

function shouldUseSsl(env = process.env, connectionString = null) {
  const rawSsl = String(env.DB_SSL || "").trim().toLowerCase();
  if (rawSsl === "false" || rawSsl === "0" || rawSsl === "disable") {
    return false;
  }
  if (rawSsl === "true" || rawSsl === "1" || rawSsl === "require") {
    return { rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED === "true" };
  }

  const targetText = `${connectionString || ""} ${env.DB_HOST || ""}`.toLowerCase();
  const isCloudHost = CLOUD_SSL_HOST_PATTERNS.some((pattern) => targetText.includes(pattern));
  const hasSslRequire = targetText.includes("sslmode=require");

  if (env.NODE_ENV === "production" || isCloudHost || hasSslRequire) {
    return { rejectUnauthorized: env.DB_SSL_REJECT_UNAUTHORIZED === "true" };
  }

  return false;
}

function getSanitizedTarget(env = process.env) {
  const connectionString = resolveConnectionString(env);
  if (connectionString) {
    try {
      const parsed = new URL(connectionString);
      const port = Number(parsed.port || 5432);
      return {
        host: parsed.hostname || "unknown",
        port,
        database: parsed.pathname ? parsed.pathname.replace(/^\//, "") || "postgres" : "postgres",
        poolerMode: port === 6543 ? "transaction" : "session_or_direct",
      };
    } catch {
      return { host: "configured", port: 5432, database: "postgres", poolerMode: "unknown" };
    }
  }

  if (env.DB_HOST) {
    const port = parseIntWithMin(env.DB_PORT, 5432, 1);
    return {
      host: String(env.DB_HOST).trim(),
      port,
      database: String(env.DB_NAME || "postgres").trim(),
      poolerMode: port === 6543 ? "transaction" : "session_or_direct",
    };
  }

  return null;
}

/**
 * Membangun konfigurasi pg.Pool yang dioptimalkan untuk server produksi cloud.
 */
function buildPoolConfig(env = process.env) {
  const connectionString = resolveConnectionString(env);
  if (!connectionString && !String(env.DB_HOST || "").trim()) {
    return null;
  }

  const config = {
    max: parseIntWithMin(env.DB_POOL_MAX, 10, 1),
    min: parseIntWithMin(env.DB_POOL_MIN, 0, 0),
    idleTimeoutMillis: parseIntWithMin(env.DB_IDLE_TIMEOUT_MS, 30000, 1000),
    connectionTimeoutMillis: parseIntWithMin(env.DB_CONNECTION_TIMEOUT_MS, 5000, 500),
    maxUses: parseIntWithMin(env.DB_POOL_MAX_USES, 7500, 1),
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
    allowExitOnIdle: env.NODE_ENV === "test",
    ssl: shouldUseSsl(env, connectionString),
  };

  if (connectionString) {
    config.connectionString = connectionString;
  } else {
    config.host = String(env.DB_HOST).trim();
    config.port = parseIntWithMin(env.DB_PORT, 5432, 1);
    config.user = env.DB_USER;
    config.password = env.DB_PASSWORD;
    config.database = env.DB_NAME || "postgres";
  }

  return config;
}

/**
 * Membuat instance pg.Pool baru beserta handler error agar idle disconnect tidak menjatuhkan proses.
 */
function createPool(env = process.env) {
  const config = buildPoolConfig(env);
  if (!config) {
    return null;
  }

  const pool = new Pool(config);
  pool.on("error", (err) => {
    console.error("Database pool idle client error:", err.message);
  });
  return pool;
}

/**
 * Mengambil singleton pg.Pool jika DATABASE_URL/DB_HOST tersedia.
 */
function getPool() {
  if (!singletonPool && isPoolConfigured(process.env)) {
    singletonPool = createPool(process.env);
  }
  return singletonPool;
}

function getPoolStats(poolInstance = getPool(), env = process.env) {
  const target = getSanitizedTarget(env);
  if (!poolInstance) {
    return {
      configured: false,
      totalCount: 0,
      idleCount: 0,
      waitingCount: 0,
      max: 0,
      idleTimeoutMillis: 0,
      connectionTimeoutMillis: 0,
      target,
    };
  }

  const options = poolInstance.options || {};
  return {
    configured: true,
    totalCount: Number(poolInstance.totalCount ?? 0),
    idleCount: Number(poolInstance.idleCount ?? 0),
    waitingCount: Number(poolInstance.waitingCount ?? 0),
    max: Number(options.max ?? 10),
    idleTimeoutMillis: Number(options.idleTimeoutMillis ?? 30000),
    connectionTimeoutMillis: Number(options.connectionTimeoutMillis ?? 5000),
    sslEnabled: Boolean(options.ssl),
    target,
  };
}

function isTransientDbError(error) {
  if (!error) return false;
  if (error.code && TRANSIENT_ERROR_CODES.has(String(error.code))) {
    return true;
  }
  const msg = String(error.message || "").toLowerCase();
  return (
    msg.includes("connection terminated unexpectedly") ||
    msg.includes("timeout exceeded") ||
    msg.includes("connection reset") ||
    msg.includes("econnreset")
  );
}

/**
 * Menjalankan kueri SQL melalui pool dengan mekanisme retry untuk error jaringan sementara.
 */
async function queryWithRetry(sql, params = [], options = {}) {
  const poolInstance = options.pool || getPool();
  if (!poolInstance) {
    const err = new Error("Database pool belum dikonfigurasi (DATABASE_URL atau DB_HOST belum diatur)");
    err.code = "POOL_NOT_CONFIGURED";
    throw err;
  }

  const retries = parseIntWithMin(options.retries, 2, 0);
  const baseDelayMs = parseIntWithMin(options.baseDelayMs, 150, 10);

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await poolInstance.query(sql, params);
    } catch (error) {
      lastError = error;
      if (attempt === retries || !isTransientDbError(error)) {
        throw error;
      }
      const waitMs = baseDelayMs * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }

  throw lastError;
}

/**
 * Menutup singleton pool secara graceful saat server berhenti.
 */
async function closePool() {
  if (!singletonPool) {
    return false;
  }
  const poolToClose = singletonPool;
  singletonPool = null;
  await poolToClose.end();
  return true;
}

/**
 * Mendaftarkan handler SIGINT/SIGTERM agar server HTTP dan database pool tertutup bersih.
 */
function registerGracefulShutdown(server) {
  let shuttingDown = false;
  const handleSignal = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Menerima ${signal}, menutup server dan database pool...`);
    server.close(async () => {
      try {
        await closePool();
      } catch (err) {
        console.error("Gagal menutup database pool:", err.message);
      }
      process.exit(0);
    });
  };

  process.on("SIGINT", () => handleSignal("SIGINT"));
  process.on("SIGTERM", () => handleSignal("SIGTERM"));
}

module.exports = {
  buildPoolConfig,
  createPool,
  getPool,
  closePool,
  registerGracefulShutdown,
  isPoolConfigured,
  getPoolStats,
  getSanitizedTarget,
  shouldUseSsl,
  isTransientDbError,
  queryWithRetry,
};

const {
  getPool,
  isPoolConfigured,
  getPoolStats,
  queryWithRetry,
} = require("../config/dbPool");

function loadSupabaseClient() {
  try {
    return require("../config/supabaseAdmin");
  } catch {
    try {
      return require("../config/supabaseClient");
    } catch {
      return null;
    }
  }
}

function summarizeLatencies(latencies) {
  if (!latencies.length) {
    return { minMs: 0, avgMs: 0, p95Ms: 0, maxMs: 0 };
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  const p95Index = Math.min(sorted.length - 1, Math.ceil(sorted.length * 0.95) - 1);

  return {
    minMs: sorted[0],
    avgMs: Math.round((sum / sorted.length) * 100) / 100,
    p95Ms: sorted[p95Index],
    maxMs: sorted[sorted.length - 1],
  };
}

/**
 * Memverifikasi koneksi dan status pool PostgreSQL.
 */
async function checkPoolHealth(poolInstance = getPool()) {
  if (!poolInstance && !isPoolConfigured()) {
    return {
      configured: false,
      ok: false,
      status: "unconfigured",
      latencyMs: null,
      pool: getPoolStats(null),
    };
  }

  const startedAt = Date.now();
  try {
    const result = await queryWithRetry(
      "SELECT 1 AS ok, NOW() AS server_time, current_database() AS database_name",
      [],
      { pool: poolInstance, retries: 1 }
    );
    const row = result.rows && result.rows[0] ? result.rows[0] : {};
    return {
      configured: true,
      ok: true,
      status: "connected",
      latencyMs: Date.now() - startedAt,
      databaseName: row.database_name || null,
      serverTime: row.server_time || null,
      pool: getPoolStats(poolInstance),
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      status: "error",
      latencyMs: Date.now() - startedAt,
      error: error.message,
      code: error.code || null,
      pool: getPoolStats(poolInstance),
    };
  }
}

/**
 * Memverifikasi konektivitas ke Supabase Cloud REST API.
 */
async function checkSupabaseHealth(supabaseOverride = null) {
  const supabase = supabaseOverride || loadSupabaseClient();
  if (!supabase) {
    return {
      configured: false,
      ok: false,
      status: "unconfigured",
      latencyMs: null,
    };
  }

  const startedAt = Date.now();
  try {
    const { count, error } = await supabase
      .from("products")
      .select("id", { count: "exact", head: true });

    if (error) {
      return {
        configured: true,
        ok: false,
        status: "error",
        latencyMs: Date.now() - startedAt,
        error: error.message,
      };
    }

    return {
      configured: true,
      ok: true,
      status: "connected",
      latencyMs: Date.now() - startedAt,
      productCount: count ?? null,
    };
  } catch (error) {
    return {
      configured: true,
      ok: false,
      status: "error",
      latencyMs: Date.now() - startedAt,
      error: error.message,
    };
  }
}

/**
 * Pemeriksaan kesehatan database gabungan (pg.Pool + Supabase Cloud).
 */
async function checkDatabaseHealth({ pool, supabase } = {}) {
  const [poolResult, supabaseResult] = await Promise.all([
    checkPoolHealth(pool),
    checkSupabaseHealth(supabase),
  ]);

  let overallOk = false;
  let status = "unhealthy";
  let mode = "none";

  if (poolResult.configured && supabaseResult.configured) {
    mode = "dual";
    if (poolResult.ok && supabaseResult.ok) {
      overallOk = true;
      status = "ok";
    } else if (poolResult.ok || supabaseResult.ok) {
      overallOk = false;
      status = "degraded";
    }
  } else if (poolResult.configured) {
    mode = "pg-pool";
    overallOk = poolResult.ok;
    status = poolResult.ok ? "ok" : "unhealthy";
  } else if (supabaseResult.configured) {
    mode = "supabase-rest";
    overallOk = supabaseResult.ok;
    status = supabaseResult.ok ? "ok" : "unhealthy";
  }

  return {
    ok: overallOk,
    status,
    mode,
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    environment: process.env.NODE_ENV || "development",
    checks: {
      pgPool: poolResult,
      supabase: supabaseResult,
    },
  };
}

/**
 * Menguji stabilitas pool database dengan kueri konkuren multi-ronde.
 */
async function runPoolStabilityCheck({ concurrency = 10, rounds = 2, pool } = {}) {
  const safeConcurrency = Math.min(50, Math.max(1, Number(concurrency) || 10));
  const safeRounds = Math.min(10, Math.max(1, Number(rounds) || 2));
  const poolInstance = pool || getPool();

  if (!poolInstance) {
    return {
      configured: false,
      ok: false,
      message: "Database pool belum dikonfigurasi (DATABASE_URL atau DB_HOST belum diatur)",
      poolBefore: getPoolStats(null),
      poolAfter: getPoolStats(null),
    };
  }

  const poolBefore = getPoolStats(poolInstance);
  const latencies = [];
  const backendPids = new Set();
  const errors = [];
  let peakTotalCount = poolBefore.totalCount;
  let peakWaitingCount = poolBefore.waitingCount;

  const startedAt = Date.now();

  for (let round = 0; round < safeRounds; round += 1) {
    const tasks = Array.from({ length: safeConcurrency }, async () => {
      const qStart = Date.now();
      const res = await poolInstance.query(
        "SELECT 1 AS ok, pg_backend_pid() AS backend_pid"
      );
      const snapshot = getPoolStats(poolInstance);
      peakTotalCount = Math.max(peakTotalCount, snapshot.totalCount);
      peakWaitingCount = Math.max(peakWaitingCount, snapshot.waitingCount);
      return {
        latencyMs: Date.now() - qStart,
        backendPid: res.rows && res.rows[0] ? res.rows[0].backend_pid : null,
      };
    });

    const settled = await Promise.allSettled(tasks);
    for (const item of settled) {
      if (item.status === "fulfilled") {
        latencies.push(item.value.latencyMs);
        if (item.value.backendPid !== null && item.value.backendPid !== undefined) {
          backendPids.add(item.value.backendPid);
        }
      } else {
        errors.push(item.reason ? item.reason.message : "Unknown pool error");
      }
    }
  }

  const poolAfter = getPoolStats(poolInstance);
  const totalQueries = safeConcurrency * safeRounds;
  const succeeded = latencies.length;
  const failed = errors.length;
  const successRate = totalQueries > 0 ? Math.round((succeeded / totalQueries) * 10000) / 100 : 0;

  return {
    configured: true,
    ok: failed === 0 && poolAfter.waitingCount === 0,
    totalDurationMs: Date.now() - startedAt,
    concurrency: safeConcurrency,
    rounds: safeRounds,
    totalQueries,
    succeeded,
    failed,
    successRate,
    uniqueBackendPids: backendPids.size,
    latency: summarizeLatencies(latencies),
    poolBefore,
    poolPeak: {
      totalCount: peakTotalCount,
      waitingCount: peakWaitingCount,
    },
    poolAfter,
    errors: errors.slice(0, 5),
  };
}

module.exports = {
  checkPoolHealth,
  checkSupabaseHealth,
  checkDatabaseHealth,
  runPoolStabilityCheck,
  summarizeLatencies,
};

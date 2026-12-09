const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const { isPoolConfigured, closePool } = require("../config/dbPool");
const {
  checkPoolHealth,
  checkSupabaseHealth,
  runPoolStabilityCheck,
  summarizeLatencies,
} = require("../services/healthService");

function parseCliArgs(argv) {
  const args = {
    url: process.env.CLOUD_API_URL || "",
    concurrency: 15,
    rounds: 3,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--url" && argv[i + 1]) {
      args.url = argv[i + 1];
      i += 1;
    } else if (token.startsWith("--url=")) {
      args.url = token.slice("--url=".length);
    } else if (token === "--concurrency" && argv[i + 1]) {
      args.concurrency = Number(argv[i + 1]) || args.concurrency;
      i += 1;
    } else if (token.startsWith("--concurrency=")) {
      args.concurrency = Number(token.slice("--concurrency=".length)) || args.concurrency;
    } else if (token === "--rounds" && argv[i + 1]) {
      args.rounds = Number(argv[i + 1]) || args.rounds;
      i += 1;
    } else if (token.startsWith("--rounds=")) {
      args.rounds = Number(token.slice("--rounds=".length)) || args.rounds;
    } else if (token === "--json") {
      args.json = true;
    }
  }

  return args;
}

async function timedFetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const res = await fetch(url, { signal: controller.signal });
    const latencyMs = Date.now() - startedAt;
    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { ok: res.ok, status: res.status, latencyMs, body };
  } finally {
    clearTimeout(timer);
  }
}

async function verifyRemoteCloudServer(baseUrl, { concurrency, rounds }) {
  const cleanBase = String(baseUrl).trim().replace(/\/+$/, "");
  const liveness = await timedFetchJson(`${cleanBase}/api/health`).catch((err) => ({
    ok: false,
    status: 0,
    latencyMs: 0,
    error: err.message,
  }));

  let dbEndpointPath = "/api/health/db";
  let dbProbe = await timedFetchJson(`${cleanBase}${dbEndpointPath}`).catch((err) => ({
    ok: false,
    status: 0,
    latencyMs: 0,
    error: err.message,
  }));

  // Fallback jika server cloud belum merilis /api/health/db, uji endpoint DB publik
  if (dbProbe.status === 404) {
    dbEndpointPath = "/api/products?limit=1";
    dbProbe = await timedFetchJson(`${cleanBase}${dbEndpointPath}`).catch((err) => ({
      ok: false,
      status: 0,
      latencyMs: 0,
      error: err.message,
    }));
  }

  const latencies = [];
  const failures = [];
  const safeConcurrency = Math.min(30, Math.max(1, Number(concurrency) || 10));
  const safeRounds = Math.min(5, Math.max(1, Number(rounds) || 2));

  for (let round = 0; round < safeRounds; round += 1) {
    const burst = Array.from({ length: safeConcurrency }, () =>
      timedFetchJson(`${cleanBase}${dbEndpointPath}`)
    );
    const settled = await Promise.allSettled(burst);
    for (const item of settled) {
      if (item.status === "fulfilled" && item.value.ok) {
        latencies.push(item.value.latencyMs);
      } else if (item.status === "fulfilled") {
        failures.push(`HTTP ${item.value.status}`);
      } else {
        failures.push(item.reason ? item.reason.message : "Fetch error");
      }
    }
  }

  const totalRequests = safeConcurrency * safeRounds;
  return {
    baseUrl: cleanBase,
    endpointTested: dbEndpointPath,
    livenessOk: liveness.ok,
    livenessStatus: liveness.status,
    dbReadinessOk: dbProbe.ok,
    dbReadinessStatus: dbProbe.status,
    totalRequests,
    succeeded: latencies.length,
    failed: failures.length,
    successRate: totalRequests > 0 ? Math.round((latencies.length / totalRequests) * 10000) / 100 : 0,
    latency: summarizeLatencies(latencies),
    errors: failures.slice(0, 5),
    ok: dbProbe.ok && failures.length === 0,
  };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const report = {
    timestamp: new Date().toISOString(),
    pgPool: null,
    poolStability: null,
    supabaseRest: null,
    cloudServer: null,
    overallOk: true,
  };

  if (isPoolConfigured()) {
    report.pgPool = await checkPoolHealth();
    report.poolStability = await runPoolStabilityCheck({
      concurrency: args.concurrency,
      rounds: args.rounds,
    });
    await closePool();
    if (!report.pgPool.ok || !report.poolStability.ok) {
      report.overallOk = false;
    }
  } else {
    report.pgPool = {
      configured: false,
      status: "skipped",
      message: "DATABASE_URL / DB_HOST belum diatur di backend/.env",
    };
  }

  report.supabaseRest = await checkSupabaseHealth();
  if (report.supabaseRest.configured && !report.supabaseRest.ok) {
    report.overallOk = false;
  }

  if (args.url) {
    report.cloudServer = await verifyRemoteCloudServer(args.url, {
      concurrency: args.concurrency,
      rounds: args.rounds,
    });
    if (!report.cloudServer.ok) {
      report.overallOk = false;
    }
  }

  const anyExecuted =
    (report.pgPool && report.pgPool.configured) ||
    (report.supabaseRest && report.supabaseRest.configured) ||
    Boolean(report.cloudServer);

  if (!anyExecuted) {
    report.overallOk = false;
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log("=== VERIFIKASI STABILITAS KONEKSI DATABASE POOL CLOUD ===");
    console.log(`Waktu       : ${report.timestamp}`);
    if (report.pgPool.configured) {
      console.log(
        `PostgreSQL  : ${report.pgPool.ok ? "STABIL" : "GAGAL"} (${report.pgPool.latencyMs} ms, host=${report.pgPool.pool?.target?.host}:${report.pgPool.pool?.target?.port})`
      );
      console.log(
        `Burst Pool  : ${report.poolStability.succeeded}/${report.poolStability.totalQueries} sukses (${report.poolStability.successRate}%), avg=${report.poolStability.latency.avgMs} ms, p95=${report.poolStability.latency.p95Ms} ms, waiting=${report.poolStability.poolAfter.waitingCount}`
      );
    } else {
      console.log(`PostgreSQL  : DILEWATI (${report.pgPool.message})`);
    }

    if (report.supabaseRest.configured) {
      console.log(
        `Supabase    : ${report.supabaseRest.ok ? "TERHUBUNG" : "GAGAL"} (${report.supabaseRest.latencyMs} ms)${report.supabaseRest.error ? " - " + report.supabaseRest.error : ""}`
      );
    }

    if (report.cloudServer) {
      console.log(
        `Cloud API   : ${report.cloudServer.ok ? "STABIL" : "GAGAL"} (${report.cloudServer.baseUrl}${report.cloudServer.endpointTested}, ${report.cloudServer.succeeded}/${report.cloudServer.totalRequests} sukses, p95=${report.cloudServer.latency.p95Ms} ms)`
      );
    }
    console.log(`Hasil Akhir : ${report.overallOk ? "PASS" : "FAIL"}`);
  }

  process.exit(report.overallOk ? 0 : 1);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Verifikasi gagal dijalankan:", err.message);
    process.exit(1);
  });
}

module.exports = {
  parseCliArgs,
  verifyRemoteCloudServer,
};

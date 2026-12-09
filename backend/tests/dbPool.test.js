const request = require("supertest");

const mockPoolQuery = jest.fn();
const mockPoolEnd = jest.fn(() => Promise.resolve());
const mockPoolOn = jest.fn();

const mockPoolInstance = {
  query: mockPoolQuery,
  end: mockPoolEnd,
  on: mockPoolOn,
  totalCount: 3,
  idleCount: 3,
  waitingCount: 0,
  options: {
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000,
    ssl: { rejectUnauthorized: false },
  },
};

const mockSupabaseSelectResult = jest.fn(() =>
  Promise.resolve({ count: 6, error: null })
);

const mockSupabase = {
  from: jest.fn(() => ({
    select: mockSupabaseSelectResult,
  })),
};

jest.mock("pg", () => ({
  Pool: jest.fn(() => mockPoolInstance),
}));
jest.mock("../config/supabaseAdmin", () => mockSupabase);
jest.mock("../config/supabaseClient", () => mockSupabase);
jest.mock("../config/supabase", () => ({
  auth: { getUser: jest.fn() },
}));

const dbPool = require("../config/dbPool");
const healthService = require("../services/healthService");
const app = require("../app");

describe("Database Pool Cloud Config, Health Check & Stability Verification", () => {
  const originalDatabaseUrl = process.env.DATABASE_URL;

  beforeEach(() => {
    jest.clearAllMocks();
    mockPoolInstance.totalCount = 3;
    mockPoolInstance.idleCount = 3;
    mockPoolInstance.waitingCount = 0;
    process.env.DATABASE_URL =
      "postgresql://postgres.proj123:supersecret@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres?sslmode=require";
  });

  afterAll(async () => {
    await dbPool.closePool();
    if (originalDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDatabaseUrl;
    }
  });

  test("buildPoolConfig mengkonfigurasi SSL cloud dan parameter pool dengan aman", () => {
    expect(dbPool.buildPoolConfig({})).toBeNull();
    expect(
      dbPool.buildPoolConfig({ DATABASE_URL: "https://lqmsypgjfvmlmzilkxyp.supabase.co" })
    ).toBeNull();

    const cloudConfig = dbPool.buildPoolConfig({
      DATABASE_URL:
        "postgresql://postgres.abc:secret123@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres",
      DB_POOL_MAX: "15",
      DB_IDLE_TIMEOUT_MS: "20000",
      DB_CONNECTION_TIMEOUT_MS: "4000",
    });

    expect(cloudConfig.max).toBe(15);
    expect(cloudConfig.idleTimeoutMillis).toBe(20000);
    expect(cloudConfig.connectionTimeoutMillis).toBe(4000);
    expect(cloudConfig.keepAlive).toBe(true);
    expect(cloudConfig.ssl).toEqual({ rejectUnauthorized: false });

    const sanitized = dbPool.getSanitizedTarget({
      DATABASE_URL:
        "postgresql://postgres.abc:secret123@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres",
    });
    expect(sanitized).toEqual({
      host: "aws-0-ap-southeast-1.pooler.supabase.com",
      port: 6543,
      database: "postgres",
      poolerMode: "transaction",
    });
    expect(JSON.stringify(sanitized)).not.toContain("secret123");
  });

  test("queryWithRetry melakukan retry pada error jaringan sementara dan berhenti pada SQL syntax error", async () => {
    const transientErr = new Error("Connection reset by peer");
    transientErr.code = "ECONNRESET";

    mockPoolQuery
      .mockRejectedValueOnce(transientErr)
      .mockResolvedValueOnce({ rows: [{ ok: 1 }] });

    const res = await dbPool.queryWithRetry("SELECT 1 AS ok", [], {
      pool: mockPoolInstance,
      retries: 2,
      baseDelayMs: 10,
    });
    expect(res.rows[0].ok).toBe(1);
    expect(mockPoolQuery).toHaveBeenCalledTimes(2);

    const syntaxErr = new Error("invalid input syntax");
    syntaxErr.code = "22P02";
    mockPoolQuery.mockRejectedValueOnce(syntaxErr);

    await expect(
      dbPool.queryWithRetry("SELECT * FROM products WHERE id = $1", ["bad"], {
        pool: mockPoolInstance,
        retries: 2,
        baseDelayMs: 10,
      })
    ).rejects.toThrow("invalid input syntax");
    expect(mockPoolQuery).toHaveBeenCalledTimes(3);
  });

  test("GET /api/health mengembalikan status liveness 200", async () => {
    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe("ok");
  });

  test("GET /api/health/db mengembalikan 200 saat pool & Supabase stabil, dan 503 saat pool gagal", async () => {
    mockPoolQuery.mockResolvedValue({
      rows: [{ ok: 1, server_time: "2026-12-09T11:30:00Z", database_name: "postgres" }],
    });
    mockSupabaseSelectResult.mockResolvedValue({ count: 6, error: null });

    const okRes = await request(app).get("/api/health/db");
    expect(okRes.status).toBe(200);
    expect(okRes.body.success).toBe(true);
    expect(okRes.body.data.mode).toBe("dual");
    expect(okRes.body.data.checks.pgPool.ok).toBe(true);
    expect(okRes.body.data.checks.supabase.ok).toBe(true);

    const poolErr = new Error("timeout exceeded when trying to connect");
    poolErr.code = "ETIMEDOUT";
    mockPoolQuery.mockRejectedValue(poolErr);

    const failRes = await request(app).get("/api/health/db");
    expect(failRes.status).toBe(503);
    expect(failRes.body.success).toBe(false);
    expect(failRes.body.data.checks.pgPool.ok).toBe(false);
  });

  test("GET /api/health/db/stability memerlukan admin dan mengembalikan metrik kestabilan pool", async () => {
    const unauthRes = await request(app).get("/api/health/db/stability");
    expect(unauthRes.status).toBe(401);

    mockPoolQuery.mockResolvedValue({ rows: [{ ok: 1, backend_pid: 4210 }] });

    const res = await request(app)
      .get("/api/health/db/stability?concurrency=5&rounds=2")
      .set("Authorization", "Bearer admin-token-test");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.totalQueries).toBe(10);
    expect(res.body.data.succeeded).toBe(10);
    expect(res.body.data.failed).toBe(0);
    expect(res.body.data.successRate).toBe(100);
    expect(res.body.data.poolAfter.waitingCount).toBe(0);
    expect(res.body.data.latency).toHaveProperty("p95Ms");
  });

  test("runPoolStabilityCheck mendeteksi kegagalan kueri atau antrean pool yang macet", async () => {
    const customPool = {
      totalCount: 2,
      idleCount: 1,
      waitingCount: 0,
      options: { max: 5, idleTimeoutMillis: 30000, connectionTimeoutMillis: 5000, ssl: true },
      query: jest
        .fn()
        .mockResolvedValueOnce({ rows: [{ ok: 1, backend_pid: 101 }] })
        .mockRejectedValueOnce(new Error("remaining connection slots are reserved")),
    };

    const report = await healthService.runPoolStabilityCheck({
      concurrency: 2,
      rounds: 1,
      pool: customPool,
    });

    expect(report.ok).toBe(false);
    expect(report.succeeded).toBe(1);
    expect(report.failed).toBe(1);
    expect(report.successRate).toBe(50);
  });
});

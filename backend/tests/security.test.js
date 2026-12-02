const request = require("supertest");
const {
  sanitizeString,
  sanitizeSearchPattern,
  sanitizeValue,
} = require("../utils/sanitize");
const { getAllowedOrigins, createCorsOptions } = require("../config/corsConfig");

const mockQueryCalls = [];
let mockQueryResponse = { data: [], count: 0, error: null };

function createQueryBuilder() {
  const builder = {
    select: jest.fn((...args) => {
      mockQueryCalls.push(["select", ...args]);
      return builder;
    }),
    insert: jest.fn((...args) => {
      mockQueryCalls.push(["insert", ...args]);
      return builder;
    }),
    ilike: jest.fn((...args) => {
      mockQueryCalls.push(["ilike", ...args]);
      return builder;
    }),
    or: jest.fn((...args) => {
      mockQueryCalls.push(["or", ...args]);
      return builder;
    }),
    order: jest.fn(() => builder),
    range: jest.fn(() => builder),
    single: jest.fn(() => Promise.resolve(mockQueryResponse)),
    maybeSingle: jest.fn(() => Promise.resolve(mockQueryResponse)),
    then: (resolve, reject) => Promise.resolve(mockQueryResponse).then(resolve, reject),
  };
  return builder;
}

const mockSupabase = {
  from: jest.fn(() => createQueryBuilder()),
};

jest.mock("../config/supabaseAdmin", () => mockSupabase);
jest.mock("../config/supabaseClient", () => mockSupabase);
jest.mock("../config/supabase", () => ({
  auth: { getUser: jest.fn() },
}));

const app = require("../app");

describe("Input Sanitization", () => {
  beforeEach(() => {
    mockQueryCalls.length = 0;
    mockQueryResponse = { data: [], count: 0, error: null };
    jest.clearAllMocks();
  });

  test("sanitizeString menghapus tag script/HTML, null byte, dan protokol berbahaya", () => {
    expect(sanitizeString("  <b>Bibit</b> <script>alert(1)</script>Mangga\u0000  ")).toBe(
      "Bibit Mangga"
    );
    expect(sanitizeString("javascript:alert(1)")).toBe("alert(1)");
  });

  test("sanitizeSearchPattern membersihkan karakter injeksi operator PostgREST", () => {
    expect(sanitizeSearchPattern("jeruk,name.eq.1)")).toBe("jeruk name.eq.1");
  });

  test("sanitizeValue membiarkan field password tetap utuh dan membuang key prototype pollution", () => {
    const raw = JSON.parse(
      '{"name":"  <i>Huda</i>  ","password":"  <p@ss>!  ","__proto__":{"polluted":true}}'
    );
    const cleaned = sanitizeValue(raw);

    expect(cleaned.name).toBe("Huda");
    expect(cleaned.password).toBe("  <p@ss>!  ");
    expect(Object.prototype.hasOwnProperty.call(cleaned, "__proto__")).toBe(false);
    expect(({}).polluted).toBeUndefined();
  });

  test("middleware sanitasi membersihkan req.body pada POST /api/products dan req.query pada GET /api/products", async () => {
    mockQueryResponse = {
      data: { id: 1, name: "Bibit Anggur", price: 30000, stock: 5 },
      error: null,
    };

    await request(app)
      .post("/api/products")
      .set("Authorization", "Bearer admin-token-test")
      .send({
        name: "  <script>xss()</script>Bibit Anggur  ",
        description: "<b>Manis</b> dan segar",
        price: 30000,
        stock: 5,
      });

    const insertCall = mockQueryCalls.find((call) => call[0] === "insert");
    expect(insertCall[1][0].name).toBe("Bibit Anggur");
    expect(insertCall[1][0].description).toBe("Manis dan segar");

    mockQueryResponse = { data: [], count: 0, error: null };
    await request(app).get("/api/products?search=%3Cscript%3Ex%3C/script%3Ejeruk");

    expect(mockQueryCalls).toContainEqual([
      "or",
      "name.ilike.%jeruk%,description.ilike.%jeruk%",
    ]);
  });
});

describe("CORS Configuration", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  test("getAllowedOrigins memuat origin dev default dan CORS_ORIGINS dari environment", () => {
    process.env.NODE_ENV = "production";
    process.env.CORS_ORIGINS = "https://bibitunggul.id/, https://admin.bibitunggul.id";

    expect(getAllowedOrigins()).toEqual([
      "https://bibitunggul.id",
      "https://admin.bibitunggul.id",
    ]);
  });

  test("createCorsOptions mengizinkan origin terdaftar dan menolak origin asing dengan status 403", () => {
    const options = createCorsOptions(["https://bibitunggul.id"]);

    options.origin("https://bibitunggul.id/", (err, allowed) => {
      expect(err).toBeNull();
      expect(allowed).toBe(true);
    });

    options.origin("https://attacker.example", (err) => {
      expect(err).toBeInstanceOf(Error);
      expect(err.statusCode).toBe(403);
    });
  });

  test("Express app mengirim header CORS untuk origin yang diizinkan dan memblokir origin tidak dikenal (403)", async () => {
    const allowedRes = await request(app)
      .get("/")
      .set("Origin", "http://localhost:5173");

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
    expect(allowedRes.headers["access-control-allow-credentials"]).toBe("true");

    const preflightRes = await request(app)
      .options("/api/products")
      .set("Origin", "http://localhost:5173")
      .set("Access-Control-Request-Method", "POST");

    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers["access-control-allow-methods"]).toContain("POST");

    const blockedRes = await request(app)
      .get("/")
      .set("Origin", "https://evil-domain.example");

    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.success).toBe(false);
  });
});

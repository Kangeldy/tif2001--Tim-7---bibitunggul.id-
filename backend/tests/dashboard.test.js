const request = require("supertest");

const mockTableResponses = {};
const mockQueryCalls = [];

function createTableBuilder(tableName) {
  const resolveTable = () =>
    Promise.resolve(mockTableResponses[tableName] || { data: [], count: 0, error: null });

  const builder = {
    select: jest.fn((...args) => {
      mockQueryCalls.push([tableName, "select", ...args]);
      return builder;
    }),
    gte: jest.fn((...args) => {
      mockQueryCalls.push([tableName, "gte", ...args]);
      return builder;
    }),
    lte: jest.fn((...args) => {
      mockQueryCalls.push([tableName, "lte", ...args]);
      return builder;
    }),
    then: (resolve, reject) => resolveTable().then(resolve, reject),
  };
  return builder;
}

const mockSupabase = {
  from: jest.fn((table) => {
    mockQueryCalls.push([table, "from"]);
    return createTableBuilder(table);
  }),
};

const mockGetUser = jest.fn();

jest.mock("../config/supabaseAdmin", () => mockSupabase);
jest.mock("../config/supabaseClient", () => mockSupabase);
jest.mock("../config/supabase", () => ({
  auth: { getUser: mockGetUser },
}));

const app = require("../app");

describe("Dashboard Statistics Aggregation Endpoint (COUNT & SUM)", () => {
  beforeEach(() => {
    mockQueryCalls.length = 0;
    jest.clearAllMocks();

    mockTableResponses.products = {
      data: [
        { id: 1, price: 25000, stock: 20, category: "Buah", is_active: true },
        { id: 2, price: 5000, stock: 5, category: "Sayuran", is_active: true },
        { id: 3, price: 10000, stock: 0, category: "Sayuran", is_active: false },
      ],
      count: 3,
      error: null,
    };

    mockTableResponses.orders = {
      data: [
        { id: 1, status: "completed", total_amount: 50000, payment_method: "cod", created_at: "2026-12-01T10:00:00Z" },
        { id: 2, status: "pending", total_amount: 25000, payment_method: "transfer", created_at: "2026-12-02T10:00:00Z" },
        { id: 3, status: "cancelled", total_amount: 15000, payment_method: "cod", created_at: "2026-12-02T11:00:00Z" },
      ],
      count: 3,
      error: null,
    };

    mockTableResponses.order_items = {
      data: [
        { quantity: 2, subtotal: 50000 },
        { quantity: 1, subtotal: 25000 },
      ],
      error: null,
    };

    mockTableResponses.users = {
      data: null,
      count: 14,
      error: null,
    };
  });

  test("menolak akses tanpa token dengan status 401", async () => {
    const res = await request(app).get("/api/dashboard/stats");
    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  test("menolak akses user non-admin dengan status 403", async () => {
    mockGetUser.mockResolvedValueOnce({
      data: {
        user: {
          id: "user-1",
          email: "pelanggan@example.com",
          role: "customer",
          app_metadata: { role: "customer" },
        },
      },
      error: null,
    });

    const res = await request(app)
      .get("/api/dashboard/stats")
      .set("Authorization", "Bearer real-customer-jwt");

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  test("mengembalikan agregasi COUNT dan SUM untuk produk, pesanan, item terjual, dan pengguna", async () => {
    const res = await request(app)
      .get("/api/dashboard/stats")
      .set("Authorization", "Bearer admin-token-test");

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.summary).toEqual({
      totalProducts: 3,
      totalStock: 25,
      totalOrders: 3,
      totalRevenue: 75000,
      totalItemsSold: 3,
      totalUsers: 14,
    });

    expect(res.body.data.products).toMatchObject({
      totalProducts: 3,
      activeProducts: 2,
      totalStock: 25,
      totalInventoryValue: 525000,
      lowStockProducts: 1,
      outOfStockProducts: 1,
    });

    expect(res.body.data.orders).toMatchObject({
      totalOrders: 3,
      activeOrders: 2,
      totalRevenue: 75000,
      completedRevenue: 50000,
      pendingRevenue: 25000,
      averageOrderValue: 37500,
      totalItemsSold: 3,
      totalItemsSubtotal: 75000,
      byStatus: {
        completed: { count: 1, sum: 50000 },
        pending: { count: 1, sum: 25000 },
        cancelled: { count: 1, sum: 15000 },
      },
      byPaymentMethod: {
        cod: { count: 2, sum: 65000 },
        transfer: { count: 1, sum: 25000 },
      },
    });
  });

  test("mendukung filter rentang tanggal dan menolak tanggal tidak valid", async () => {
    const invalidRes = await request(app)
      .get("/api/dashboard/stats?startDate=bukan-tanggal")
      .set("Authorization", "Bearer admin-token-test");

    expect(invalidRes.status).toBe(400);

    const validRes = await request(app)
      .get("/api/dashboard/stats?startDate=2026-12-01&endDate=2026-12-02")
      .set("Authorization", "Bearer admin-token-test");

    expect(validRes.status).toBe(200);
    expect(mockQueryCalls).toContainEqual(["orders", "gte", "created_at", "2026-12-01"]);
    expect(mockQueryCalls).toContainEqual(["orders", "lte", "created_at", "2026-12-02"]);
  });
});

const dbPool = require("../config/dbPool");

let supabase;
try {
  supabase = require("../config/supabaseAdmin");
} catch {
  supabase = require("../config/supabaseClient");
}

function summarizeProducts(rows, exactCount) {
  const categoryMap = new Map();
  let activeProducts = 0;
  let totalStock = 0;
  let totalInventoryValue = 0;
  let lowStockProducts = 0;
  let outOfStockProducts = 0;

  for (const row of rows) {
    const stock = Math.max(0, Number(row.stock) || 0);
    const price = Math.max(0, Number(row.price) || 0);
    const categoryName = (row.category || "Lainnya").trim() || "Lainnya";

    if (row.is_active !== false) activeProducts += 1;
    if (stock === 0) outOfStockProducts += 1;
    else if (stock <= 10) lowStockProducts += 1;

    totalStock += stock;
    totalInventoryValue += price * stock;

    const current = categoryMap.get(categoryName) || {
      category: categoryName,
      count: 0,
      totalStock: 0,
      inventoryValue: 0,
    };
    current.count += 1;
    current.totalStock += stock;
    current.inventoryValue += price * stock;
    categoryMap.set(categoryName, current);
  }

  return {
    totalProducts: exactCount !== null && exactCount !== undefined ? exactCount : rows.length,
    activeProducts,
    totalStock,
    totalInventoryValue,
    lowStockProducts,
    outOfStockProducts,
    byCategory: Array.from(categoryMap.values()),
  };
}

function summarizeOrders(rows, exactCount) {
  let totalRevenue = 0;
  let completedRevenue = 0;
  let pendingRevenue = 0;
  let activeOrderCount = 0;
  const byStatus = {};
  const byPaymentMethod = {};

  for (const row of rows) {
    const amount = Math.max(0, Number(row.total_amount) || 0);
    const status = (row.status || "pending").toLowerCase();
    const method = (row.payment_method || "unknown").toLowerCase();

    if (!byStatus[status]) byStatus[status] = { count: 0, sum: 0 };
    byStatus[status].count += 1;
    byStatus[status].sum += amount;

    if (!byPaymentMethod[method]) byPaymentMethod[method] = { count: 0, sum: 0 };
    byPaymentMethod[method].count += 1;
    byPaymentMethod[method].sum += amount;

    if (status !== "cancelled") {
      totalRevenue += amount;
      activeOrderCount += 1;
    }
    if (status === "completed" || status === "paid") {
      completedRevenue += amount;
    }
    if (status === "pending") {
      pendingRevenue += amount;
    }
  }

  return {
    totalOrders: exactCount !== null && exactCount !== undefined ? exactCount : rows.length,
    activeOrders: activeOrderCount,
    totalRevenue,
    completedRevenue,
    pendingRevenue,
    averageOrderValue: activeOrderCount > 0 ? Math.round(totalRevenue / activeOrderCount) : 0,
    byStatus,
    byPaymentMethod,
  };
}

function summarizeOrderItems(rows) {
  let totalItemsSold = 0;
  let totalItemsSubtotal = 0;

  for (const row of rows) {
    totalItemsSold += Math.max(0, Number(row.quantity) || 0);
    totalItemsSubtotal += Math.max(0, Number(row.subtotal) || 0);
  }

  return {
    totalItemsSold,
    totalItemsSubtotal,
  };
}

/**
 * Menjalankan agregasi statistik langsung di PostgreSQL (COUNT/SUM/GROUP BY)
 * untuk meminimalkan transfer data dari database cloud ke server Express.
 */
async function getDashboardStatsFromPool({ startDate, endDate } = {}) {
  const orderParams = [];
  const orderConditions = [];
  if (startDate) {
    orderParams.push(startDate);
    orderConditions.push(`created_at >= $${orderParams.length}`);
  }
  if (endDate) {
    orderParams.push(endDate);
    orderConditions.push(`created_at <= $${orderParams.length}`);
  }
  const orderWhereClause = orderConditions.length ? `WHERE ${orderConditions.join(" AND ")}` : "";

  const [
    productTotalsRes,
    productCategoryRes,
    orderTotalsRes,
    orderStatusRes,
    orderPaymentRes,
    orderItemsRes,
    usersRes,
  ] = await Promise.all([
    dbPool.queryWithRetry(
      `SELECT
        COUNT(*)::int AS total_products,
        COUNT(*) FILTER (WHERE COALESCE(is_active, TRUE) = TRUE)::int AS active_products,
        COALESCE(SUM(GREATEST(stock, 0)), 0)::bigint AS total_stock,
        COALESCE(SUM(GREATEST(price, 0) * GREATEST(stock, 0)), 0)::numeric AS total_inventory_value,
        COUNT(*) FILTER (WHERE stock > 0 AND stock <= 10)::int AS low_stock_products,
        COUNT(*) FILTER (WHERE COALESCE(stock, 0) = 0)::int AS out_of_stock_products
      FROM public.products`
    ),
    dbPool.queryWithRetry(
      `SELECT
        COALESCE(NULLIF(TRIM(c.name), ''), 'Lainnya') AS category,
        COUNT(*)::int AS count,
        COALESCE(SUM(GREATEST(p.stock, 0)), 0)::bigint AS total_stock,
        COALESCE(SUM(GREATEST(p.price, 0) * GREATEST(p.stock, 0)), 0)::numeric AS inventory_value
      FROM public.products p
      LEFT JOIN public.categories c ON c.id = p.category_id
      GROUP BY COALESCE(NULLIF(TRIM(c.name), ''), 'Lainnya')`
    ),
    dbPool.queryWithRetry(
      `SELECT
        COUNT(*)::int AS total_orders,
        COUNT(*) FILTER (WHERE LOWER(COALESCE(status, 'pending')) <> 'cancelled')::int AS active_orders,
        COALESCE(SUM(GREATEST(total_amount, 0)) FILTER (WHERE LOWER(COALESCE(status, 'pending')) <> 'cancelled'), 0)::numeric AS total_revenue,
        COALESCE(SUM(GREATEST(total_amount, 0)) FILTER (WHERE LOWER(COALESCE(status, 'pending')) IN ('completed', 'paid')), 0)::numeric AS completed_revenue,
        COALESCE(SUM(GREATEST(total_amount, 0)) FILTER (WHERE LOWER(COALESCE(status, 'pending')) = 'pending'), 0)::numeric AS pending_revenue
      FROM public.orders
      ${orderWhereClause}`,
      orderParams
    ),
    dbPool.queryWithRetry(
      `SELECT
        LOWER(COALESCE(status, 'pending')) AS status,
        COUNT(*)::int AS count,
        COALESCE(SUM(GREATEST(total_amount, 0)), 0)::numeric AS sum
      FROM public.orders
      ${orderWhereClause}
      GROUP BY LOWER(COALESCE(status, 'pending'))`,
      orderParams
    ),
    dbPool.queryWithRetry(
      `SELECT
        LOWER(COALESCE(payment_method, 'unknown')) AS payment_method,
        COUNT(*)::int AS count,
        COALESCE(SUM(GREATEST(total_amount, 0)), 0)::numeric AS sum
      FROM public.orders
      ${orderWhereClause}
      GROUP BY LOWER(COALESCE(payment_method, 'unknown'))`,
      orderParams
    ),
    dbPool.queryWithRetry(
      `SELECT
        COALESCE(SUM(GREATEST(quantity, 0)), 0)::bigint AS total_items_sold,
        COALESCE(SUM(GREATEST(subtotal, 0)), 0)::numeric AS total_items_subtotal
      FROM public.order_items`
    ),
    dbPool.queryWithRetry(`SELECT COUNT(*)::int AS total_users FROM public.users`),
  ]);

  const prodRow = productTotalsRes.rows[0] || {};
  const ordRow = orderTotalsRes.rows[0] || {};
  const itemRow = orderItemsRes.rows[0] || {};
  const userRow = usersRes.rows[0] || {};

  const activeOrders = Number(ordRow.active_orders) || 0;
  const totalRevenue = Number(ordRow.total_revenue) || 0;

  const byStatus = {};
  for (const row of orderStatusRes.rows || []) {
    byStatus[row.status] = { count: Number(row.count) || 0, sum: Number(row.sum) || 0 };
  }

  const byPaymentMethod = {};
  for (const row of orderPaymentRes.rows || []) {
    byPaymentMethod[row.payment_method] = { count: Number(row.count) || 0, sum: Number(row.sum) || 0 };
  }

  const productsSummary = {
    totalProducts: Number(prodRow.total_products) || 0,
    activeProducts: Number(prodRow.active_products) || 0,
    totalStock: Number(prodRow.total_stock) || 0,
    totalInventoryValue: Number(prodRow.total_inventory_value) || 0,
    lowStockProducts: Number(prodRow.low_stock_products) || 0,
    outOfStockProducts: Number(prodRow.out_of_stock_products) || 0,
    byCategory: (productCategoryRes.rows || []).map((row) => ({
      category: row.category,
      count: Number(row.count) || 0,
      totalStock: Number(row.total_stock) || 0,
      inventoryValue: Number(row.inventory_value) || 0,
    })),
  };

  const ordersSummary = {
    totalOrders: Number(ordRow.total_orders) || 0,
    activeOrders,
    totalRevenue,
    completedRevenue: Number(ordRow.completed_revenue) || 0,
    pendingRevenue: Number(ordRow.pending_revenue) || 0,
    averageOrderValue: activeOrders > 0 ? Math.round(totalRevenue / activeOrders) : 0,
    byStatus,
    byPaymentMethod,
  };

  const totalItemsSold = Number(itemRow.total_items_sold) || 0;
  const totalItemsSubtotal = Number(itemRow.total_items_subtotal) || 0;
  const totalUsers = Number(userRow.total_users) || 0;

  return {
    summary: {
      totalProducts: productsSummary.totalProducts,
      totalStock: productsSummary.totalStock,
      totalOrders: ordersSummary.totalOrders,
      totalRevenue: ordersSummary.totalRevenue,
      totalItemsSold,
      totalUsers,
    },
    products: productsSummary,
    orders: {
      ...ordersSummary,
      totalItemsSold,
      totalItemsSubtotal,
    },
    users: {
      totalUsers,
    },
    filter: {
      startDate: startDate || null,
      endDate: endDate || null,
    },
  };
}

const getDashboardStats = async ({ startDate, endDate } = {}) => {
  if (dbPool.isPoolConfigured()) {
    try {
      return await getDashboardStatsFromPool({ startDate, endDate });
    } catch (poolErr) {
      console.warn("SQL pool dashboard fallback ke Supabase REST:", poolErr.message);
    }
  }

  const productsPromise = supabase
    .from("products")
    .select("id, price, stock, category, is_active", { count: "exact" });

  let ordersQuery = supabase
    .from("orders")
    .select("id, status, total_amount, payment_method, created_at", { count: "exact" });

  if (startDate) {
    ordersQuery = ordersQuery.gte("created_at", startDate);
  }
  if (endDate) {
    ordersQuery = ordersQuery.lte("created_at", endDate);
  }

  const orderItemsPromise = supabase.from("order_items").select("quantity, subtotal");
  const usersPromise = supabase.from("users").select("id", { count: "exact", head: true });

  const [productsRes, ordersRes, orderItemsRes, usersRes] = await Promise.all([
    productsPromise,
    ordersQuery,
    orderItemsPromise,
    usersPromise,
  ]);

  if (productsRes.error) throw productsRes.error;
  if (ordersRes.error) throw ordersRes.error;
  if (orderItemsRes.error) throw orderItemsRes.error;
  if (usersRes.error) throw usersRes.error;

  const productsSummary = summarizeProducts(productsRes.data || [], productsRes.count);
  const ordersSummary = summarizeOrders(ordersRes.data || [], ordersRes.count);
  const itemsSummary = summarizeOrderItems(orderItemsRes.data || []);
  const totalUsers = usersRes.count ?? (usersRes.data ? usersRes.data.length : 0);

  return {
    summary: {
      totalProducts: productsSummary.totalProducts,
      totalStock: productsSummary.totalStock,
      totalOrders: ordersSummary.totalOrders,
      totalRevenue: ordersSummary.totalRevenue,
      totalItemsSold: itemsSummary.totalItemsSold,
      totalUsers,
    },
    products: productsSummary,
    orders: {
      ...ordersSummary,
      totalItemsSold: itemsSummary.totalItemsSold,
      totalItemsSubtotal: itemsSummary.totalItemsSubtotal,
    },
    users: {
      totalUsers,
    },
    filter: {
      startDate: startDate || null,
      endDate: endDate || null,
    },
  };
};

module.exports = {
  getDashboardStats,
  getDashboardStatsFromPool,
};

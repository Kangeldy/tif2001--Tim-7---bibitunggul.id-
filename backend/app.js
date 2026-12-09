const express = require("express");
const cors = require("cors");
const { corsOptions } = require("./config/corsConfig");
const sanitizeMiddleware = require("./middlewares/sanitizeMiddleware");
const productRoutes = require("./routes/productRoutes");
const authRoutes = require("./routes/authRoutes");
const orderRoutes = require("./routes/orderRoutes");
const dashboardRoutes = require("./routes/dashboardRoutes");
const healthRoutes = require("./routes/healthRoutes");
const errorMiddleware = require("./middlewares/errorMiddleware");

const app = express();

app.use(cors(corsOptions));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use(sanitizeMiddleware);

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "API Bibit Tanaman berjalan",
  });
});

app.use("/api/products", productRoutes);
// Routes autentikasi
app.use("/api/auth", authRoutes);
// Routes pesanan (orders)
app.use("/api/orders", orderRoutes);
// Routes agregasi statistik dasbor
app.use("/api/dashboard", dashboardRoutes);
// Routes health check & verifikasi database pool
app.use("/api/health", healthRoutes);

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint tidak ditemukan",
  });
});

app.use(errorMiddleware);

module.exports = app;

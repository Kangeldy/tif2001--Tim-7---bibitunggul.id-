const express = require("express");
const router = express.Router();

const verifyAuth = require("../middlewares/verifyAuth");
const verifyAdmin = require("../middlewares/verifyAdmin");
const {
  getHealth,
  getDatabaseHealth,
  verifyDatabasePoolStability,
} = require("../controllers/healthController");

// Liveness & database readiness endpoints
router.get("/", getHealth);
router.get("/db", getDatabaseHealth);

// Uji beban koneksi pool (khusus admin)
router.get("/db/stability", verifyAuth, verifyAdmin, verifyDatabasePoolStability);

module.exports = router;

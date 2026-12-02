const express = require("express");
const router = express.Router();

const verifyAuth = require("../middlewares/verifyAuth");
const verifyAdmin = require("../middlewares/verifyAdmin");
const { getStats } = require("../controllers/dashboardController");

// Endpoint agregasi statistik dasbor (khusus admin)
router.get("/", verifyAuth, verifyAdmin, getStats);
router.get("/stats", verifyAuth, verifyAdmin, getStats);

module.exports = router;

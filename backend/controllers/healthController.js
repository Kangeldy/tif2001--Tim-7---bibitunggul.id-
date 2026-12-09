const healthService = require("../services/healthService");

const getHealth = async (req, res, next) => {
  try {
    if (req.query.check === "db" || req.query.deep === "true") {
      const report = await healthService.checkDatabaseHealth();
      return res.status(report.ok ? 200 : 503).json({
        success: report.ok,
        message: report.ok
          ? "Server dan koneksi database stabil"
          : "Koneksi database mengalami gangguan",
        data: report,
      });
    }

    return res.status(200).json({
      success: true,
      message: "Server backend sehat dan berjalan",
      data: {
        status: "ok",
        uptimeSeconds: Math.round(process.uptime()),
        environment: process.env.NODE_ENV || "development",
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    return next(error);
  }
};

const getDatabaseHealth = async (req, res, next) => {
  try {
    const report = await healthService.checkDatabaseHealth();
    return res.status(report.ok ? 200 : 503).json({
      success: report.ok,
      message: report.ok
        ? "Koneksi database pool terverifikasi stabil"
        : "Verifikasi koneksi database gagal atau terdegradasi",
      data: report,
    });
  } catch (error) {
    return next(error);
  }
};

const verifyDatabasePoolStability = async (req, res, next) => {
  try {
    const concurrency = req.query.concurrency;
    const rounds = req.query.rounds;
    const report = await healthService.runPoolStabilityCheck({ concurrency, rounds });

    if (!report.configured) {
      return res.status(503).json({
        success: false,
        message: report.message,
        data: report,
      });
    }

    return res.status(report.ok ? 200 : 503).json({
      success: report.ok,
      message: report.ok
        ? "Stabilitas koneksi database pool terverifikasi baik"
        : "Terdeteksi kegagalan pada uji stabilitas database pool",
      data: report,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getHealth,
  getDatabaseHealth,
  verifyDatabasePoolStability,
};

const dashboardService = require("../services/dashboardService");

function isValidDateString(value) {
  if (!value) return true;
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

const getStats = async (req, res, next) => {
  try {
    const { startDate, endDate } = req.query;

    if (!isValidDateString(startDate) || !isValidDateString(endDate)) {
      return res.status(400).json({
        success: false,
        message: "Format startDate atau endDate tidak valid",
      });
    }

    const stats = await dashboardService.getDashboardStats({ startDate, endDate });

    return res.status(200).json({
      success: true,
      message: "Berhasil mengambil statistik dasbor",
      data: stats,
    });
  } catch (error) {
    next(error);
  }
};

module.exports = {
  getStats,
};

function errorMiddleware(err, req, res, next) {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({
      success: false,
      message: "Format JSON pada request tidak valid",
    });
  }

  const statusCode = err.statusCode || err.status || 500;
  if (statusCode >= 500) {
    console.error(err.message);
  }

  const message =
    statusCode >= 500 ? "Terjadi kesalahan pada server" : err.message || "Permintaan tidak valid";

  return res.status(statusCode).json({
    success: false,
    message,
  });
}

module.exports = errorMiddleware;

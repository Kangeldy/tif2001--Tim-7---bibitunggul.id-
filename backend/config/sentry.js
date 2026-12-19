/**
 * Inisialisasi Sentry Error Logging untuk Backend bibitunggul.id.
 * DSN wajib disetel melalui environment variable SENTRY_DSN (GitHub Secrets / Render Env).
 * Tidak pernah melakukan hardcoding DSN atau kredensial sensitif di kode sumber.
 */
function initSentry(app) {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) {
    return null;
  }

  try {
    // eslint-disable-next-line global-require
    const Sentry = require("@sentry/node");
    Sentry.init({
      dsn,
      environment: process.env.NODE_ENV || "development",
      tracesSampleRate: 0.1,
    });

    if (app && typeof Sentry.setupExpressErrorHandler === "function") {
      Sentry.setupExpressErrorHandler(app);
    }

    return Sentry;
  } catch (err) {
    console.warn("Sentry SDK belum terpasang:", err.message);
    return null;
  }
}

module.exports = { initSentry };

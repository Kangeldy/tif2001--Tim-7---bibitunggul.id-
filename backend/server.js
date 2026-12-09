
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });

const app = require("./app");
const { registerGracefulShutdown } = require("./config/dbPool");

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, () => {
  console.log(`Backend berjalan di port ${PORT}`);
});

registerGracefulShutdown(server);


require("dotenv").config({
    path: require("path").join(__dirname, ".env")
  });
  
const app = require("./app");
const { registerGracefulShutdown } = require("./config/dbPool");

const PORT = process.env.PORT || 3000;

const server = app.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
});

registerGracefulShutdown(server);
const path = require("node:path");

module.exports = {
    port: Number(process.env.PORT || 3000),
    dataDir: process.env.DATA_DIR || path.join(__dirname, "..", "data"),
    publicDir: path.join(__dirname, "..", "public"),
    sessionSecret: process.env.SESSION_SECRET || "local-dev-secret-change-me"
};

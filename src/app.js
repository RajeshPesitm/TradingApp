const express = require("express");
const session = require("express-session");
const helmet = require("helmet");
const { publicDir, sessionSecret } = require("./config");
const apiRoutes = require("./routes");
const { errorHandler } = require("./middleware/error-handler");

const app = express();

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(session({
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 8 * 60 * 60 * 1000
    }
}));

app.get("/.well-known/appspecific/com.chrome.devtools.json", (req, res) => res.status(204).end());
app.get("/favicon.ico", (req, res) => res.status(204).end());
app.use(express.static(publicDir));
app.use("/api", apiRoutes);
app.use(errorHandler);

module.exports = app;

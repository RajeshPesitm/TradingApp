const express = require("express");
const bcrypt = require("bcryptjs");
const { id, now, read, updateMany } = require("../data/store");
const { fail } = require("../lib/errors");
const { asyncRoute, lockedRoute } = require("../middleware/async-route");

const router = express.Router();

router.post("/register", lockedRoute(async (req, res) => {
    const username = String(req.body.username || "").trim().toLowerCase();
    const password = String(req.body.password || "");
    if (!/^[a-z0-9_]{3,24}$/.test(username) || password.length < 8) {
        fail(400, "Username must be 3–24 letters/numbers/underscores and password at least 8 characters.");
    }
    const users = read("participants");
    if (users.some(user => user.username === username)) fail(409, "Username already exists.");
    const user = { id: id("usr"), username, passwordHash: await bcrypt.hash(password, 10), createdAt: now() };
    const wallets = read("wallets");
    wallets.push({ participantId: user.id, balance: 50000, reserved: 0, totalPurchases: 0, totalSales: 0 });
    await updateMany({ participants: [...users, user], wallets });
    req.session.userId = user.id;
    res.status(201).json({ user: { id: user.id, username: user.username } });
}));

router.post("/login", asyncRoute(async (req, res) => {
    const username = String(req.body.username || "").trim().toLowerCase();
    const user = read("participants").find(item => item.username === username);
    if (!user || !await bcrypt.compare(String(req.body.password || ""), user.passwordHash)) {
        return res.status(401).json({ error: "Invalid username or password." });
    }
    req.session.userId = user.id;
    res.json({ user: { id: user.id, username: user.username } });
}));

router.post("/logout", (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);
        res.json({ ok: true });
    });
});

router.get("/me", (req, res) => {
    const user = req.session.userId && read("participants").find(item => item.id === req.session.userId);
    res.json({ user: user ? { id: user.id, username: user.username } : null });
});

module.exports = router;

const express = require("express");
const { read } = require("../data/store");
const { requireUser } = require("../middleware/require-user");

const router = express.Router();

router.get("/wallet/ledger", requireUser, (req, res) => {
    res.json({ entries: read("wallet_ledger").filter(item => item.participantId === req.user.id).reverse() });
});

router.get("/portfolio/ledger", requireUser, (req, res) => {
    res.json({ entries: read("portfolio_ledger").filter(item => item.participantId === req.user.id).reverse() });
});

module.exports = router;

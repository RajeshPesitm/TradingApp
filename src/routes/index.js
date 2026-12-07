const express = require("express");
const authRoutes = require("./auth");
const marketplaceRoutes = require("./marketplace");
const orderRoutes = require("./orders");
const offerRoutes = require("./offers");
const ledgerRoutes = require("./ledgers");

const router = express.Router();

router.use("/auth", authRoutes);
router.use("/marketplace", marketplaceRoutes);
router.use("/orders", orderRoutes);
router.use("/offers", offerRoutes);
router.use(ledgerRoutes);

module.exports = router;

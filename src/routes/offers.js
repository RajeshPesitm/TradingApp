const express = require("express");
const { now, read, updateMany } = require("../data/store");
const { fail } = require("../lib/errors");
const { lockedRoute } = require("../middleware/async-route");
const { requireUser } = require("../middleware/require-user");
const {
    addNotification,
    executeTrade,
    isActiveOrder,
    orderById,
    priceFrom,
    quantityFrom
} = require("../services/trading");

const router = express.Router();

router.post("/:id/action", requireUser, lockedRoute(async (req, res) => {
    const offers = read("offers");
    const offer = offers.find(item => item.id === req.params.id);
    if (!offer || offer.status !== "OPEN") fail(404, "Open offer not found.");
    if (offer.toId !== req.user.id) fail(403, "Only the offer recipient can respond.");
    const action = String(req.body.action || "").toUpperCase();
    const found = orderById(offer.orderId);
    if (!found || !isActiveOrder(found.order)) fail(409, "The related order is no longer open.");
    const buyOrders = read("buy_orders");
    const sellOrders = read("sell_orders");
    const order = (found.order.type === "BUY" ? buyOrders : sellOrders)
        .find(item => item.id === found.order.id);
    const notifications = read("notifications");
    if (action === "REJECT") {
        offer.status = "REJECTED";
        offer.history.push({ by: req.user.id, action: "REJECT", at: now() });
        addNotification(notifications, offer.fromId, "Your offer was rejected.", "offer");
        await updateMany({ offers, notifications });
        return res.json({ offer });
    }
    if (action === "COUNTER") {
        const quantity = req.body.quantity === undefined ? offer.quantity : quantityFrom(req.body.quantity);
        if (quantity > order.remaining) fail(400, "Counteroffer quantity cannot exceed the order's remaining quantity.");
        const price = priceFrom(req.body.price);
        offer.history.push({ by: req.user.id, quantity, price, action: "COUNTER", at: now() });
        [offer.fromId, offer.toId] = [offer.toId, offer.fromId];
        offer.quantity = quantity;
        offer.price = price;
        addNotification(notifications, offer.toId, "You received a counteroffer.", "offer");
        await updateMany({ offers, notifications });
        return res.json({ offer });
    }
    if (action !== "ACCEPT") fail(400, "Action must be ACCEPT, COUNTER, or REJECT.");
    const result = executeTrade({ order, offer, offers, buyOrders, sellOrders });
    const changes = {
        [found.name]: found.name === "buy_orders" ? buyOrders : sellOrders,
        offers: result.offers,
        wallets: result.wallets,
        portfolios: result.portfolios,
        wallet_ledger: result.walletLedger,
        portfolio_ledger: result.portfolioLedger,
        transactions: [...read("transactions"), result.transaction],
        notifications: result.notifications
    };
    await updateMany(changes);
    res.json({ offer, transaction: result.transaction });
}));

module.exports = router;

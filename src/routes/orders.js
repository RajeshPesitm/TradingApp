const express = require("express");
const { id, now, read, updateMany } = require("../data/store");
const { fail } = require("../lib/errors");
const { lockedRoute } = require("../middleware/async-route");
const { requireUser } = require("../middleware/require-user");
const {
    addNotification,
    allOrders,
    amountFor,
    availableMoney,
    availableStock,
    enrichOrder,
    isActiveOrder,
    orderById,
    orderFiles,
    priceFrom,
    quantityFrom,
    roundMoney,
    sumReservedMoney
} = require("../services/trading");

const router = express.Router();

router.post("/", requireUser, lockedRoute(async (req, res) => {
    const type = String(req.body.type || "").toUpperCase();
    const variantId = String(req.body.variantId || "");
    const quantity = quantityFrom(req.body.quantity);
    const price = priceFrom(req.body.price);
    if (!["BUY", "SELL"].includes(type)) fail(400, "Order type must be BUY or SELL.");
    if (!read("product_variants").some(variant => variant.id === variantId)) fail(400, "Choose a valid product variant.");
    if (type === "BUY" && availableMoney(req.user.id) < amountFor(quantity, price)) {
        fail(409, "Insufficient available wallet funds for this buy order.");
    }
    if (type === "SELL" && availableStock(req.user.id, variantId) < quantity) {
        fail(409, "Insufficient available stock for this sell order.");
    }
    const name = orderFiles(type);
    const orders = read(name);
    const order = {
        id: id("ord"),
        participantId: req.user.id, type, variantId, quantity,
        remaining: quantity, price, description: String(req.body.description || "").trim().slice(0, 250),
        status: "OPEN", createdAt: now()
    };
    orders.push(order);
    const changes = { [name]: orders };
    if (type === "BUY") {
        const wallets = read("wallets");
        const wallet = wallets.find(item => item.participantId === req.user.id);
        wallet.reserved = roundMoney(Math.max(Number(wallet.reserved || 0), sumReservedMoney(req.user.id)) + amountFor(quantity, price));
        changes.wallets = wallets;
    } else {
        const portfolios = read("portfolios");
        const portfolio = portfolios.find(item => item.participantId === req.user.id && item.variantId === variantId);
        portfolio.reserved = Math.max(Number(portfolio.reserved || 0), allOrders().filter(item =>
            item.participantId === req.user.id && item.type === "SELL" && item.variantId === variantId && isActiveOrder(item)
        ).reduce((sum, item) => sum + item.remaining, 0)) + quantity;
        changes.portfolios = portfolios;
    }
    await updateMany(changes);
    res.status(201).json({ order: enrichOrder(order) });
}));

router.post("/:id/cancel", requireUser, lockedRoute(async (req, res) => {
    const found = orderById(req.params.id);
    if (!found || found.order.participantId !== req.user.id) fail(404, "Order not found.");
    const { order, name } = found;
    if (!isActiveOrder(order)) fail(409, "Only open orders can be cancelled.");
    order.status = "CANCELLED";
    const changes = { [name]: found.orders.filter(item => item.type === order.type) };
    if (order.type === "BUY") {
        const wallets = read("wallets");
        const wallet = wallets.find(item => item.participantId === req.user.id);
        wallet.reserved = sumReservedMoney(req.user.id, order.id);
        changes.wallets = wallets;
    } else {
        const portfolios = read("portfolios");
        const portfolio = portfolios.find(item => item.participantId === req.user.id && item.variantId === order.variantId);
        if (portfolio) portfolio.reserved = allOrders().filter(item =>
            item.id !== order.id && item.participantId === req.user.id &&
            item.type === "SELL" && item.variantId === order.variantId && isActiveOrder(item)
        ).reduce((sum, item) => sum + item.remaining, 0);
        changes.portfolios = portfolios;
    }
    await updateMany(changes);
    res.json({ order });
}));

router.post("/:id/offers", requireUser, lockedRoute(async (req, res) => {
    const found = orderById(req.params.id);
    if (!found || !isActiveOrder(found.order)) fail(404, "Open order not found.");
    const { order } = found;
    if (order.participantId === req.user.id) fail(400, "You cannot make an offer on your own order.");
    const quantity = quantityFrom(req.body.quantity);
    if (quantity > order.remaining) fail(400, "Offer quantity cannot exceed the order's remaining quantity.");
    const price = priceFrom(req.body.price);
    const offer = {
        id: id("off"),
        orderId: order.id, orderType: order.type, variantId: order.variantId,
        fromId: req.user.id, toId: order.participantId, quantity, price, status: "OPEN",
        history: [{ by: req.user.id, quantity, price, action: "OFFER", at: now() }],
        createdAt: now()
    };
    const offers = read("offers");
    offers.push(offer);
    const notifications = read("notifications");
    addNotification(notifications, order.participantId, `New offer received for order ${order.id}.`, "offer");
    await updateMany({ offers, notifications });
    res.status(201).json({ offer });
}));

module.exports = router;

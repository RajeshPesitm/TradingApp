const express = require("express");
const { read } = require("../data/store");
const { requireUser } = require("../middleware/require-user");
const {
    allOrders,
    availableMoney,
    enrichOrder,
    isActiveOrder
} = require("../services/trading");

const router = express.Router();

router.get("/", requireUser, (req, res) => {
    const activeOrders = allOrders().filter(isActiveOrder).map(enrichOrder);
    const ownOrders = allOrders().filter(order => order.participantId === req.user.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(enrichOrder);
    const offers = read("offers").filter(offer =>
        offer.fromId === req.user.id || offer.toId === req.user.id
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const transactions = read("transactions").filter(item =>
        item.buyerId === req.user.id || item.sellerId === req.user.id
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const wallet = read("wallets").find(item => item.participantId === req.user.id) || {
        participantId: req.user.id, balance: 0, reserved: 0
    };
    const portfolio = read("portfolios").filter(item => item.participantId === req.user.id)
        .map(item => {
            const variant = read("product_variants").find(entry => entry.id === item.variantId);
            const product = variant && read("products").find(entry => entry.id === variant.productId);
            return { ...item, variantName: variant ? variant.name : "Unknown product", productName: product ? product.name : "Unknown product" };
        });
    res.json({
        products: read("products"),
        variants: read("product_variants"),
        orders: activeOrders,
        ownOrders,
        offers,
        transactions,
        wallet: { ...wallet, available: availableMoney(req.user.id) },
        portfolio,
        notifications: read("notifications").filter(item => item.participantId === req.user.id)
    });
});

module.exports = router;

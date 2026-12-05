const express = require("express");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const bcrypt = require("bcryptjs");
const session = require("express-session");
const helmet = require("helmet");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA = process.env.DATA_DIR || path.join(__dirname, "data");
const FILES = [
    "participants", "wallets", "products", "product_variants", "portfolios",
    "buy_orders", "sell_orders", "offers", "transactions", "wallet_ledger",
    "portfolio_ledger", "notifications"
];
let writeQueue = Promise.resolve();
const id = prefix => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
const now = () => new Date().toISOString();
const ACTIVE = new Set(["OPEN", "PARTIALLY_FILLED"]);

const seed = {
    participants: [],
    wallets: [],
    products: [
        { id: "PROD001", name: "Mango", category: "Fruits" },
        { id: "PROD002", name: "Apple", category: "Fruits" },
        { id: "PROD003", name: "Banana", category: "Fruits" },
        { id: "PROD004", name: "Orange", category: "Fruits" }
    ],
    product_variants: [
        ["VAR001", "PROD001", "Mango 1 KG"], ["VAR002", "PROD001", "Mango 3 KG"],
        ["VAR003", "PROD001", "Mango 5 KG"], ["VAR004", "PROD002", "Apple 1 KG"],
        ["VAR005", "PROD002", "Apple 3 KG"], ["VAR006", "PROD002", "Apple 5 KG"],
        ["VAR007", "PROD003", "Banana 1 Dozen"], ["VAR008", "PROD003", "Banana 2 Dozen"],
        ["VAR009", "PROD003", "Banana 5 Dozen"], ["VAR010", "PROD004", "Orange 1 KG"],
        ["VAR011", "PROD004", "Orange 3 KG"]
    ].map(([variantId, productId, name]) => ({ id: variantId, productId, name })),
    portfolios: [],
    buy_orders: [],
    sell_orders: [],
    offers: [],
    transactions: [],
    wallet_ledger: [],
    portfolio_ledger: [],
    notifications: []
};

function read(name) {
    return JSON.parse(fs.readFileSync(path.join(DATA, name + ".json"), "utf8"));
}

function writeDirect(name, data) {
    fs.writeFileSync(path.join(DATA, name + ".json"), JSON.stringify(data, null, 2));
}

async function updateMany(changes) {
    for (const [name, data] of Object.entries(changes)) {
        const target = path.join(DATA, name + ".json");
        const tmp = target + ".tmp";
        fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
        fs.renameSync(tmp, target);
    }
}

function withDataLock(fn) {
    const result = writeQueue.then(fn);
    writeQueue = result.then(() => undefined, () => undefined);
    return result;
}

async function initData() {
    fs.mkdirSync(DATA, { recursive: true });
    for (const name of FILES) {
        const file = path.join(DATA, name + ".json");
        if (!fs.existsSync(file)) writeDirect(name, seed[name] || []);
    }
    const participants = read("participants");
    if (!participants.length) {
        const seeded = [];
        for (const username of ["trader1", "trader2", "trader3"]) {
            seeded.push({
                id: id("usr"),
                username,
                passwordHash: await bcrypt.hash("password123", 10),
                createdAt: now()
            });
        }
        await updateMany({
            participants: seeded,
            wallets: seeded.map(user => ({
                participantId: user.id, balance: 50000, reserved: 0,
                totalPurchases: 0, totalSales: 0
            }))
        });
    }
}

const userById = uid => read("participants").find(user => user.id === uid);
const orderFiles = type => type === "BUY" ? "buy_orders" : "sell_orders";
const allOrders = () => [...read("buy_orders"), ...read("sell_orders")];
const isActiveOrder = order => ACTIVE.has(order.status) && Number(order.remaining) > 0;
const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const amountFor = (quantity, price) => roundMoney(quantity * price);

function fail(status, message) {
    const error = new Error(message);
    error.status = status;
    throw error;
}

function asyncRoute(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function lockedRoute(fn) {
    return asyncRoute((req, res) => withDataLock(() => fn(req, res)));
}

function requireUser(req, res, next) {
    const user = req.session.userId && userById(req.session.userId);
    if (!user) return res.status(401).json({ error: "Please sign in to continue." });
    req.user = user;
    next();
}

function quantityFrom(value) {
    const quantity = Number(value);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) fail(400, "Quantity must be a positive whole number.");
    return quantity;
}

function priceFrom(value) {
    const price = Number(value);
    if (!Number.isFinite(price) || price <= 0 || roundMoney(price) !== price) {
        fail(400, "Price must be a positive amount with no more than two decimal places.");
    }
    return price;
}

function orderById(orderId) {
    const orders = allOrders();
    const order = orders.find(item => item.id === orderId);
    return order && { order, name: orderFiles(order.type), orders };
}

function sumReservedMoney(participantId, exceptOrderId) {
    return allOrders().filter(order =>
        order.participantId === participantId && order.type === "BUY" &&
        order.id !== exceptOrderId && isActiveOrder(order)
    ).reduce((sum, order) => sum + amountFor(order.remaining, order.price), 0);
}

function availableMoney(participantId, exceptOrderId) {
    const wallet = read("wallets").find(item => item.participantId === participantId);
    if (!wallet) return 0;
    const excluded = allOrders().find(order => order.id === exceptOrderId);
    const cachedWithoutExcluded = Math.max(
        0,
        Number(wallet.reserved || 0) -
        (excluded && excluded.type === "BUY" && excluded.participantId === participantId && isActiveOrder(excluded)
            ? amountFor(excluded.remaining, excluded.price) : 0)
    );
    return roundMoney(wallet.balance - Math.max(
        sumReservedMoney(participantId, exceptOrderId),
        cachedWithoutExcluded
    ));
}

function availableStock(participantId, variantId, exceptOrderId) {
    const portfolio = read("portfolios").find(item =>
        item.participantId === participantId && item.variantId === variantId
    );
    if (!portfolio) return 0;
    const reservedByOrders = allOrders().filter(order =>
        order.participantId === participantId && order.type === "SELL" &&
        order.variantId === variantId && order.id !== exceptOrderId && isActiveOrder(order)
    ).reduce((sum, order) => sum + order.remaining, 0);
    const excluded = allOrders().find(order => order.id === exceptOrderId);
    const cachedWithoutExcluded = Math.max(
        0,
        Number(portfolio.reserved || 0) -
        (excluded && excluded.type === "SELL" && excluded.participantId === participantId &&
            excluded.variantId === variantId && isActiveOrder(excluded) ? excluded.remaining : 0)
    );
    return Math.max(0, portfolio.quantity - Math.max(reservedByOrders, cachedWithoutExcluded));
}

function enrichOrder(order) {
    const variant = read("product_variants").find(item => item.id === order.variantId);
    const product = variant && read("products").find(item => item.id === variant.productId);
    const participant = userById(order.participantId);
    return {
        ...order,
        variantName: variant ? variant.name : "Unknown product",
        productName: product ? product.name : "Unknown product",
        username: participant ? participant.username : "Unknown trader"
    };
}

function addNotification(notifications, participantId, message, type) {
    notifications.push({
        id: id("ntf"), participantId, message, type, read: false, createdAt: now()
    });
}

function refreshReservations(wallets, portfolios, buyOrders, sellOrders) {
    for (const wallet of wallets) {
        wallet.reserved = roundMoney(buyOrders.filter(order =>
            order.participantId === wallet.participantId && isActiveOrder(order)
        ).reduce((sum, order) => sum + amountFor(order.remaining, order.price), 0));
    }
    for (const portfolio of portfolios) {
        portfolio.reserved = sellOrders.filter(order =>
            order.participantId === portfolio.participantId &&
            order.variantId === portfolio.variantId && isActiveOrder(order)
        ).reduce((sum, order) => sum + order.remaining, 0);
    }
}

function executeTrade({ order, orderName, offer, offers, buyOrders, sellOrders }) {
    if (!isActiveOrder(order)) fail(409, "This order is no longer open.");
    const quantity = quantityFrom(offer.quantity);
    const price = priceFrom(offer.price);
    if (quantity > order.remaining) fail(409, "The order no longer has enough quantity.");
    const counterpartyId = offer.fromId === order.participantId ? offer.toId : offer.fromId;
    const buyerId = order.type === "BUY" ? order.participantId : counterpartyId;
    const sellerId = order.type === "SELL" ? order.participantId : counterpartyId;
    if (buyerId === sellerId) fail(400, "A participant cannot trade with themselves.");

    const amount = amountFor(quantity, price);
    if (availableMoney(buyerId, order.type === "BUY" ? order.id : undefined) < amount) {
        fail(409, "The buyer does not have enough available wallet funds.");
    }
    if (availableStock(sellerId, order.variantId, order.type === "SELL" ? order.id : undefined) < quantity) {
        fail(409, "The seller does not have enough available stock.");
    }

    const wallets = read("wallets");
    const buyerWallet = wallets.find(item => item.participantId === buyerId);
    const sellerWallet = wallets.find(item => item.participantId === sellerId);
    const portfolios = read("portfolios");
    let buyerPortfolio = portfolios.find(item =>
        item.participantId === buyerId && item.variantId === order.variantId
    );
    const sellerPortfolio = portfolios.find(item =>
        item.participantId === sellerId && item.variantId === order.variantId
    );
    if (!buyerWallet || !sellerWallet || !sellerPortfolio) fail(409, "Wallet or portfolio data is missing.");

    buyerWallet.balance = roundMoney(buyerWallet.balance - amount);
    buyerWallet.totalPurchases = roundMoney((buyerWallet.totalPurchases || 0) + amount);
    sellerWallet.balance = roundMoney(sellerWallet.balance + amount);
    sellerWallet.totalSales = roundMoney((sellerWallet.totalSales || 0) + amount);
    sellerPortfolio.quantity -= quantity;
    if (!buyerPortfolio) {
        buyerPortfolio = { participantId: buyerId, variantId: order.variantId, quantity: 0, reserved: 0, averagePrice: 0 };
        portfolios.push(buyerPortfolio);
    }
    const oldValue = buyerPortfolio.quantity * Number(buyerPortfolio.averagePrice || 0);
    buyerPortfolio.quantity += quantity;
    buyerPortfolio.averagePrice = roundMoney(
        (oldValue + amount) / buyerPortfolio.quantity
    );

    order.remaining -= quantity;
    order.status = order.remaining === 0
        ? (order.type === "SELL" ? "SOLD" : "FILLED")
        : "PARTIALLY_FILLED";
    offer.status = "EXECUTED";
    offer.history.push({ by: offer.toId, action: "ACCEPT_AND_EXECUTE", at: now() });

    const timestamp = now();
    const transaction = {
        id: id("txn"), offerId: offer.id, orderId: order.id, buyerId, sellerId,
        variantId: order.variantId, quantity, price, amount, createdAt: timestamp
    };
    const walletLedger = read("wallet_ledger");
    walletLedger.push(
        { id: id("wlt"), participantId: buyerId, type: "PURCHASE", amount: -amount, balance: buyerWallet.balance, reference: transaction.id, createdAt: timestamp },
        { id: id("wlt"), participantId: sellerId, type: "SALE", amount, balance: sellerWallet.balance, reference: transaction.id, createdAt: timestamp }
    );
    const portfolioLedger = read("portfolio_ledger");
    portfolioLedger.push(
        { id: id("plt"), participantId: sellerId, variantId: order.variantId, change: -quantity, reference: transaction.id, createdAt: timestamp },
        { id: id("plt"), participantId: buyerId, variantId: order.variantId, change: quantity, reference: transaction.id, createdAt: timestamp }
    );
    const notifications = read("notifications");
    addNotification(notifications, buyerId, `Trade completed: ${quantity} units for ₹${amount}.`, "success");
    addNotification(notifications, sellerId, `Trade completed: ${quantity} units for ₹${amount}.`, "success");
    refreshReservations(wallets, portfolios, buyOrders, sellOrders);

    return { transaction, wallets, portfolios, walletLedger, portfolioLedger, notifications, offers };
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "1mb" }));
app.use(session({
    secret: process.env.SESSION_SECRET || "local-dev-secret-change-me",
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
app.use(express.static(path.join(__dirname, "public")));

app.post("/api/auth/register", lockedRoute(async (req, res) => {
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

app.post("/api/auth/login", asyncRoute(async (req, res) => {
    const username = String(req.body.username || "").trim().toLowerCase();
    const user = read("participants").find(item => item.username === username);
    if (!user || !await bcrypt.compare(String(req.body.password || ""), user.passwordHash)) {
        return res.status(401).json({ error: "Invalid username or password." });
    }
    req.session.userId = user.id;
    res.json({ user: { id: user.id, username: user.username } });
}));

app.post("/api/auth/logout", (req, res, next) => {
    req.session.destroy(error => {
        if (error) return next(error);
        res.json({ ok: true });
    });
});

app.get("/api/auth/me", (req, res) => {
    const user = req.session.userId && userById(req.session.userId);
    res.json({ user: user ? { id: user.id, username: user.username } : null });
});

app.get("/api/marketplace", requireUser, (req, res) => {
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

app.post("/api/orders", requireUser, lockedRoute(async (req, res) => {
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
        id: id("ord"), participantId: req.user.id, type, variantId, quantity,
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

app.post("/api/orders/:id/cancel", requireUser, lockedRoute(async (req, res) => {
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

app.post("/api/orders/:id/offers", requireUser, lockedRoute(async (req, res) => {
    const found = orderById(req.params.id);
    if (!found || !isActiveOrder(found.order)) fail(404, "Open order not found.");
    const { order } = found;
    if (order.participantId === req.user.id) fail(400, "You cannot make an offer on your own order.");
    const quantity = quantityFrom(req.body.quantity);
    if (quantity > order.remaining) fail(400, "Offer quantity cannot exceed the order's remaining quantity.");
    const price = priceFrom(req.body.price);
    const offer = {
        id: id("off"), orderId: order.id, orderType: order.type, variantId: order.variantId,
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

app.post("/api/offers/:id/action", requireUser, lockedRoute(async (req, res) => {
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

app.get("/api/wallet/ledger", requireUser, (req, res) => {
    res.json({ entries: read("wallet_ledger").filter(item => item.participantId === req.user.id).reverse() });
});

app.get("/api/portfolio/ledger", requireUser, (req, res) => {
    res.json({ entries: read("portfolio_ledger").filter(item => item.participantId === req.user.id).reverse() });
});

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (!error.status || error.status >= 500) console.error(error);
    res.status(error.status || 500).json({
        error: error.status ? error.message : "An unexpected server error occurred."
    });
});

if (require.main === module) {
    initData().then(() => {
        app.listen(PORT, () => console.log(`Server running at http://localhost:${PORT}`));
    }).catch(error => {
        console.error("Failed to initialize application data.", error);
        process.exitCode = 1;
    });
}

module.exports = { app, initData };

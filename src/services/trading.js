const { id, now, read } = require("../data/store");
const { fail } = require("../lib/errors");
const { userById } = require("../middleware/require-user");

const ACTIVE = new Set(["OPEN", "PARTIALLY_FILLED"]);

const orderFiles = type => type === "BUY" ? "buy_orders" : "sell_orders";
const allOrders = () => [...read("buy_orders"), ...read("sell_orders")];
const isActiveOrder = order => ACTIVE.has(order.status) && Number(order.remaining) > 0;
const roundMoney = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const amountFor = (quantity, price) => roundMoney(quantity * price);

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

function executeTrade({ order, offer, offers, buyOrders, sellOrders }) {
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

module.exports = {
    addNotification,
    allOrders,
    amountFor,
    availableMoney,
    availableStock,
    enrichOrder,
    executeTrade,
    isActiveOrder,
    orderById,
    orderFiles,
    priceFrom,
    quantityFrom,
    roundMoney,
    sumReservedMoney
};

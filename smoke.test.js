const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "trading-app-test-"));
process.env.DATA_DIR = dataDir;
const { app, initData } = require("./server");
let server;
let baseUrl;
let trader1;
let trader2;

function readData(name) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, `${name}.json`), "utf8"));
}

function writeData(name, data) {
    fs.writeFileSync(path.join(dataDir, `${name}.json`), JSON.stringify(data, null, 2));
}

function createClient() {
    let cookie = "";
    return async (url, options = {}) => {
        const headers = { "Content-Type": "application/json", ...(options.headers || {}) };
        if (cookie) headers.Cookie = cookie;
        const response = await fetch(baseUrl + url, { ...options, headers });
        const setCookie = response.headers.get("set-cookie");
        if (setCookie) cookie = setCookie.split(";")[0];
        const body = response.status === 204 ? null : await response.json();
        return { status: response.status, body };
    };
}

test.before(async () => {
    await initData();
    const participants = readData("participants");
    const seller = participants.find(user => user.username === "trader2");
    writeData("portfolios", [{
        participantId: seller.id, variantId: "VAR001", quantity: 2, reserved: 0, averagePrice: 80
    }]);
    server = app.listen(0);
    await new Promise(resolve => server.once("listening", resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}/api`;
    trader1 = createClient();
    trader2 = createClient();
});

test.after(async () => {
    if (server) await new Promise((resolve, reject) =>
        server.close(error => error ? reject(error) : resolve())
    );
    fs.rmSync(dataDir, { recursive: true, force: true });
});

test("authenticated marketplace returns catalogue and participant balances", async () => {
    const anonymous = createClient();
    assert.equal((await anonymous("/marketplace")).status, 401);

    const login = await trader1("/auth/login", {
        method: "POST", body: JSON.stringify({ username: "trader1", password: "password123" })
    });
    assert.equal(login.status, 200);
    const marketplace = await trader1("/marketplace");
    assert.equal(marketplace.status, 200);
    assert.deepEqual(marketplace.body.products.map(product => product.name), ["Mango", "Apple", "Banana", "Orange"]);
    assert.equal(marketplace.body.wallet.balance, 50000);

    const sellerLogin = await trader2("/auth/login", {
        method: "POST", body: JSON.stringify({ username: "trader2", password: "password123" })
    });
    assert.equal(sellerLogin.status, 200);
});

test("order reservations, price negotiation, and settlement update balances and stock", async () => {
    const created = await trader2("/orders", {
        method: "POST",
        body: JSON.stringify({ type: "SELL", variantId: "VAR001", quantity: 2, price: 100 })
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.order.status, "OPEN");

    const offer = await trader1(`/orders/${created.body.order.id}/offers`, {
        method: "POST", body: JSON.stringify({ quantity: 2, price: 95 })
    });
    assert.equal(offer.status, 201);
    const accepted = await trader2(`/offers/${offer.body.offer.id}/action`, {
        method: "POST", body: JSON.stringify({ action: "ACCEPT" })
    });
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.transaction.amount, 190);

    const sellerState = await trader2("/marketplace");
    const buyerState = await trader1("/marketplace");
    const completedOrder = sellerState.body.ownOrders.find(order => order.id === created.body.order.id);
    assert.equal(completedOrder.status, "SOLD");
    assert.equal(completedOrder.remaining, 0);
    assert.equal(sellerState.body.wallet.balance, 50190);
    assert.equal(buyerState.body.wallet.balance, 49810);
    assert.equal(sellerState.body.portfolio[0].quantity, 0);
    assert.equal(buyerState.body.portfolio.find(item => item.variantId === "VAR001").quantity, 2);

    const oversell = await trader2("/orders", {
        method: "POST",
        body: JSON.stringify({ type: "SELL", variantId: "VAR001", quantity: 1, price: 100 })
    });
    assert.equal(oversell.status, 409);

    const unaffordableBuy = await trader1("/orders", {
        method: "POST",
        body: JSON.stringify({ type: "BUY", variantId: "VAR001", quantity: 1, price: 50000 })
    });
    assert.equal(unaffordableBuy.status, 409);

    const buyOrder = await trader1("/orders", {
        method: "POST",
        body: JSON.stringify({ type: "BUY", variantId: "VAR001", quantity: 1, price: 200 })
    });
    assert.equal(buyOrder.status, 201);
    assert.equal((await trader1("/marketplace")).body.wallet.reserved, 200);
    const cancelled = await trader1(`/orders/${buyOrder.body.order.id}/cancel`, { method: "POST" });
    assert.equal(cancelled.status, 200);
    assert.equal((await trader1("/marketplace")).body.wallet.reserved, 0);
});

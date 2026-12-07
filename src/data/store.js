const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const { dataDir } = require("../config");
const seed = require("./seed");

const FILES = [
    "participants", "wallets", "products", "product_variants", "portfolios",
    "buy_orders", "sell_orders", "offers", "transactions", "wallet_ledger",
    "portfolio_ledger", "notifications"
];
let writeQueue = Promise.resolve();

const id = prefix => `${prefix}_${crypto.randomBytes(6).toString("hex")}`;
const now = () => new Date().toISOString();

function read(name) {
    return JSON.parse(fs.readFileSync(path.join(dataDir, name + ".json"), "utf8"));
}

function writeDirect(name, data) {
    fs.writeFileSync(path.join(dataDir, name + ".json"), JSON.stringify(data, null, 2));
}

async function updateMany(changes) {
    for (const [name, data] of Object.entries(changes)) {
        const target = path.join(dataDir, name + ".json");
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
    fs.mkdirSync(dataDir, { recursive: true });
    for (const name of FILES) {
        const file = path.join(dataDir, name + ".json");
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

module.exports = { id, initData, now, read, updateMany, withDataLock };

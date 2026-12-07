module.exports = {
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

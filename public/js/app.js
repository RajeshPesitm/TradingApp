const $ = selector => document.querySelector(selector);
const state = {
    user: null,
    page: "Dashboard",
    data: null,
    marketProduct: "all",
    marketSide: "all"
};
const money = value => new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: 2
}).format(Number(value || 0));
const esc = value => String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[character]));

async function api(url, options = {}) {
    const response = await fetch("/api" + url, {
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        ...options
    });
    let data = {};
    try {
        data = await response.json();
    } catch { }
    if (!response.ok) throw Error(data.error || "Request failed.");
    return data;
}

function toast(message, error = false) {
    const element = document.createElement("div");
    element.className = "toast" + (error ? " error" : "");
    element.textContent = message;
    document.body.append(element);
    setTimeout(() => element.remove(), 3200);
}

async function refresh() {
    state.data = await api("/marketplace");
    render();
}

async function boot() {
    try {
        const { user } = await api("/auth/me");
        state.user = user;
        if (user) await refresh();
        else loginView();
    } catch (error) {
        loginView();
        toast(error.message, true);
    }
}

function loginView(register = false) {
    $("#app").innerHTML = `
        <div class="auth-wrap">
            <div class="auth-card">
                <div class="brand"><span class="brand-mark">PX</span> Product Exchange</div>
                <h1>${register ? "Create account" : "Welcome back"}</h1>
                <p class="muted">${register ? "Join the local product trading marketplace." : "Sign in to manage your marketplace activity."}</p>
                <form id="authForm">
                    <div class="field"><label>Username</label><input name="username" required minlength="3" autocomplete="username" placeholder="e.g. trader1"></div>
                    <div class="field"><label>Password</label><input name="password" type="password" required minlength="${register ? 8 : 1}" autocomplete="${register ? "new-password" : "current-password"}" placeholder="Enter password"></div>
                    <button class="btn full">${register ? "Create account" : "Sign in"}</button>
                </form>
                <div class="auth-foot">${register ? "Already have an account?" : "New to the marketplace?"}
                    <span class="link" id="toggleAuth">${register ? "Sign in" : "Create account"}</span>
                </div>
                ${register ? "" : '<div class="notice">Demo login: trader1 / password123 · trader2 / password123 · trader3 / password123</div>'}
            </div>
        </div>`;
    $("#toggleAuth").onclick = () => loginView(!register);
    $("#authForm").onsubmit = async event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        try {
            const result = await api(register ? "/auth/register" : "/auth/login", {
                method: "POST",
                body: JSON.stringify({ username: form.get("username"), password: form.get("password") })
            });
            state.user = result.user;
            state.page = "Dashboard";
            await refresh();
        } catch (error) {
            toast(error.message, true);
        }
    };
}

function metric(label, value, note = "") {
    return `<div class="card"><div class="metric-label">${esc(label)}</div><div class="metric">${value}</div><div class="metric-note">${esc(note)}</div></div>`;
}

function orderRows(orders, action = "") {
    if (!orders.length) return '<tr><td colspan="7" class="empty">No orders to show.</td></tr>';
    return orders.map(order => `<tr>
        <td><strong>${esc(order.productName)}</strong><div class="muted">${esc(order.variantName)}</div></td>
        <td><span class="badge ${order.type === "BUY" ? "blue" : "green"}">${esc(order.type)}</span></td>
        <td>${esc(order.username)}</td><td>${order.remaining} / ${order.quantity}</td>
        <td>${money(order.price)}</td><td><span class="badge ${order.status === "OPEN" ? "green" : "orange"}">${esc(order.status)}</span></td>
        <td>${action === "market"
            ? `<button class="btn small" data-action="offer" data-id="${esc(order.id)}">Make offer</button>`
            : action === "cancel" && order.participantId === state.user.id && ["OPEN", "PARTIALLY_FILLED"].includes(order.status)
                ? `<button class="btn danger small" data-action="cancel" data-id="${esc(order.id)}">Cancel</button>`
                : "—"}</td>
    </tr>`).join("");
}

function orderTable(orders, action = "") {
    return `<div class="table-wrap"><table><thead><tr>
        <th>Product</th><th>Side</th><th>Trader</th><th>Remaining</th><th>Price / unit</th><th>Status</th><th></th>
    </tr></thead><tbody>${orderRows(orders, action)}</tbody></table></div>`;
}

function offerCard(offer) {
    const incoming = offer.toId === state.user.id && offer.status === "OPEN";
    const history = offer.history.map(entry => entry.price === undefined
        ? esc(entry.action)
        : `${esc(entry.action)} · ${money(entry.price)} · ${entry.quantity || offer.quantity} units`
    ).join(" → ");
    return `<div class="panel offer-card">
        <div class="panel-head"><div><h3>${esc(offer.orderType)} order offer</h3><div class="muted">Offer ${esc(offer.id)}</div></div>
            <span class="badge ${offer.status === "OPEN" ? "orange" : offer.status === "EXECUTED" ? "green" : ""}">${esc(offer.status)}</span>
        </div>
        <p><strong>${offer.quantity} units</strong> at <strong>${money(offer.price)}</strong> per unit</p>
        <div class="muted">${history}</div>
        ${incoming ? `<div class="split offer-actions">
            <button class="btn small" data-action="accept" data-id="${esc(offer.id)}">Accept & trade</button>
            <button class="btn secondary small" data-action="counter" data-id="${esc(offer.id)}">Counter</button>
            <button class="btn danger small" data-action="reject" data-id="${esc(offer.id)}">Reject</button>
        </div>` : ""}
    </div>`;
}

function dashboardPage() {
    const { wallet, portfolio, ownOrders, offers, transactions } = state.data;
    const stockCount = portfolio.reduce((sum, item) => sum + item.quantity, 0);
    const openCount = ownOrders.filter(order => ["OPEN", "PARTIALLY_FILLED"].includes(order.status)).length;
    const pendingOffers = offers.filter(offer => offer.toId === state.user.id && offer.status === "OPEN").length;
    return `<div class="page-head"><div><h1>Dashboard</h1><p>Your trading activity at a glance.</p></div>
        <button class="btn" data-action="new-order">Place an order</button></div>
        <div class="cards">
            ${metric("Wallet balance", money(wallet.balance), `${money(wallet.available)} available to trade`)}
            ${metric("Portfolio stock", stockCount, `${portfolio.length} product variants`)}
            ${metric("Open orders", openCount, "Buy and sell orders")}
            ${metric("Offers to review", pendingOffers, "Awaiting your response")}
        </div>
        <div class="section-grid">
            <section class="panel"><div class="panel-head"><h2>My open orders</h2><button class="link" data-page="Orders">View all</button></div>
                ${orderTable(ownOrders.filter(order => ["OPEN", "PARTIALLY_FILLED"].includes(order.status)).slice(0, 5))}
            </section>
            <section class="panel"><div class="panel-head"><h2>Offers to review</h2><button class="link" data-page="Orders">View all</button></div>
                ${pendingOffers ? offers.filter(offer => offer.toId === state.user.id && offer.status === "OPEN").slice(0, 2).map(offerCard).join("") : '<div class="empty">No offers need a response.</div>'}
            </section>
        </div>
        <section class="panel"><div class="panel-head"><h2>Recent trades</h2><button class="link" data-page="Wallet">View wallet</button></div>
            ${transactionTable(transactions.slice(0, 5))}
        </section>`;
}

function transactionTable(transactions) {
    if (!transactions.length) return '<div class="empty">No completed trades yet.</div>';
    return `<div class="table-wrap"><table><thead><tr><th>Product</th><th>Quantity</th><th>Price</th><th>Total</th><th>Date</th></tr></thead><tbody>
        ${transactions.map(transaction => {
            const variant = state.data.variants.find(item => item.id === transaction.variantId);
            return `<tr><td>${esc(variant ? variant.name : transaction.variantId)}</td><td>${transaction.quantity}</td>
                <td>${money(transaction.price)}</td><td>${money(transaction.amount)}</td><td>${new Date(transaction.createdAt).toLocaleString()}</td></tr>`;
        }).join("")}</tbody></table></div>`;
}

function marketPage() {
    const selected = state.data.orders.filter(order =>
        (state.marketProduct === "all" || order.productName === state.marketProduct) &&
        (state.marketSide === "all" || order.type === state.marketSide) &&
        order.participantId !== state.user.id
    );
    return `<div class="page-head"><div><h1>Market</h1><p>Browse open buy and sell orders and negotiate a price.</p></div>
        <button class="btn" data-action="new-order">Place an order</button></div>
        <section class="panel"><div class="filters">
            <select id="filterProduct" aria-label="Filter by product"><option value="all">All products</option>
                ${state.data.products.map(product => `<option value="${esc(product.name)}" ${state.marketProduct === product.name ? "selected" : ""}>${esc(product.name)}</option>`).join("")}
            </select>
            <select id="filterSide" aria-label="Filter by order side">
                <option value="all">Buy and sell orders</option><option value="SELL" ${state.marketSide === "SELL" ? "selected" : ""}>Sell orders</option>
                <option value="BUY" ${state.marketSide === "BUY" ? "selected" : ""}>Buy orders</option>
            </select>
        </div>${orderTable(selected, "market")}</section>`;
}

function ordersPage() {
    const incoming = state.data.offers.filter(offer => offer.toId === state.user.id && offer.status === "OPEN");
    const outgoing = state.data.offers.filter(offer => offer.fromId === state.user.id || offer.toId === state.user.id);
    return `<div class="page-head"><div><h1>Orders & offers</h1><p>Track open orders and respond to price negotiations.</p></div>
        <button class="btn" data-action="new-order">Place an order</button></div>
        <section class="panel"><div class="panel-head"><h2>My orders</h2></div>${orderTable(state.data.ownOrders, "cancel")}</section>
        <section class="panel page-section"><div class="panel-head"><h2>Offers to review (${incoming.length})</h2></div>
            ${incoming.length ? incoming.map(offerCard).join("") : '<div class="empty">No offers are waiting for your response.</div>'}
        </section>
        <section class="panel page-section"><div class="panel-head"><h2>Offer history</h2></div>
            ${outgoing.length ? outgoing.map(offerCard).join("") : '<div class="empty">You have not sent or received any offers.</div>'}
        </section>`;
}

function portfolioPage() {
    const rows = state.data.portfolio.filter(item => item.quantity > 0);
    return `<div class="page-head"><div><h1>Stock portfolio</h1><p>Your current product holdings and available stock.</p></div></div>
        <div class="cards">${metric("Product variants", rows.length, "With current stock")}
            ${metric("Total units", rows.reduce((sum, item) => sum + item.quantity, 0), "Across all products")}
            ${metric("Estimated cost basis", money(rows.reduce((sum, item) => sum + item.quantity * item.averagePrice, 0)), "Based on average purchase price")}
        </div>
        <section class="panel"><div class="table-wrap"><table><thead><tr><th>Product</th><th>Quantity</th><th>Reserved</th><th>Available</th><th>Average price</th><th>Cost basis</th></tr></thead><tbody>
            ${rows.length ? rows.map(item => `<tr><td><strong>${esc(item.productName)}</strong><div class="muted">${esc(item.variantName)}</div></td>
                <td>${item.quantity}</td><td>${item.reserved || 0}</td><td>${Math.max(0, item.quantity - (item.reserved || 0))}</td>
                <td>${money(item.averagePrice)}</td><td>${money(item.quantity * item.averagePrice)}</td></tr>`).join("") : '<tr><td colspan="6" class="empty">No stock in your portfolio.</td></tr>'}
        </tbody></table></div></section>`;
}

function walletPage() {
    const wallet = state.data.wallet;
    return `<div class="page-head"><div><h1>Wallet</h1><p>Funds available for buy orders and your trade history.</p></div></div>
        <div class="cards">${metric("Wallet balance", money(wallet.balance), "Current balance")}
            ${metric("Available funds", money(wallet.available), "After open buy order reservations")}
            ${metric("Reserved funds", money(wallet.reserved), "Committed to open buy orders")}
            ${metric("Net trade volume", money(wallet.totalSales - wallet.totalPurchases), "Sales less purchases")}
        </div><section class="panel"><div class="panel-head"><h2>Completed trades</h2></div>${transactionTable(state.data.transactions)}</section>`;
}

function render() {
    const pages = {
        Dashboard: dashboardPage,
        Market: marketPage,
        Orders: ordersPage,
        Portfolio: portfolioPage,
        Wallet: walletPage
    };
    const content = (pages[state.page] || dashboardPage)();
    $("#app").innerHTML = `<div class="layout">
        <aside class="sidebar"><div class="brand"><span class="brand-mark">PX</span> Product Exchange</div>
            <div><div class="nav-label">Trading</div><nav class="nav">
                ${Object.keys(pages).map(page => `<button data-page="${page}" class="${state.page === page ? "active" : ""}">${page === "Portfolio" ? "Stock Portfolio" : page === "Orders" ? "Orders & Offers" : page}</button>`).join("")}
            </nav></div>
            <div class="sidebar-bottom">Local demo exchange · ₹ INR</div>
        </aside>
        <main class="main"><header class="topbar"><h2>${esc(state.page === "Portfolio" ? "Stock Portfolio" : state.page === "Orders" ? "Orders & Offers" : state.page)}</h2>
            <div class="user-chip"><div class="avatar">${esc(state.user.username.slice(0, 1).toUpperCase())}</div><span>${esc(state.user.username)}</span>
                <button class="btn secondary small" data-action="logout">Logout</button></div></header>
            <div class="content">${content}</div>
        </main>
    </div><div id="modalRoot"></div>`;
}

function openModal(title, body, submitLabel, onSubmit) {
    const root = $("#modalRoot");
    root.innerHTML = `<div class="modal-backdrop"><section class="modal">
        <div class="modal-head"><h2>${esc(title)}</h2><button class="close" type="button" data-action="close-modal">×</button></div>
        <form id="modalForm">${body}<div class="modal-actions"><button class="btn secondary" type="button" data-action="close-modal">Cancel</button>
            <button class="btn">${esc(submitLabel)}</button></div></form></section></div>`;
    root.querySelector(".modal-backdrop").addEventListener("click", event => {
        if (event.target.classList.contains("modal-backdrop")) root.innerHTML = "";
    });
    root.querySelector("#modalForm").onsubmit = async event => {
        event.preventDefault();
        try {
            await onSubmit(new FormData(event.currentTarget));
            root.innerHTML = "";
            await refresh();
            toast("Your request was completed.");
        } catch (error) {
            toast(error.message, true);
        }
    };
}

function orderModal() {
    const options = state.data.products.map(product => `<optgroup label="${esc(product.name)}">
        ${state.data.variants.filter(variant => variant.productId === product.id)
            .map(variant => `<option value="${esc(variant.id)}">${esc(variant.name)}</option>`).join("")}</optgroup>`).join("");
    openModal("Place a buy or sell order", `
        <div class="field"><label>Order side</label><select name="type"><option value="BUY">Buy</option><option value="SELL">Sell</option></select></div>
        <div class="field"><label>Product variant</label><select name="variantId">${options}</select></div>
        <div class="field"><label>Quantity</label><input name="quantity" type="number" min="1" step="1" required></div>
        <div class="field"><label>Price per unit (₹)</label><input name="price" type="number" min="0.01" step="0.01" required></div>
        <div class="field"><label>Description (optional)</label><textarea name="description" maxlength="250" rows="2"></textarea></div>
        <div class="notice">Buy orders reserve wallet funds; sell orders reserve stock until filled or cancelled.</div>`,
    "Create order", async form => api("/orders", {
        method: "POST",
        body: JSON.stringify({
            type: form.get("type"), variantId: form.get("variantId"),
            quantity: form.get("quantity"), price: form.get("price"),
            description: form.get("description")
        })
    }));
}

function offerModal(orderId) {
    const order = state.data.orders.find(item => item.id === orderId);
    if (!order) return;
    openModal(`Make offer · ${order.productName}`, `
        <p class="muted">${esc(order.variantName)} · ${order.remaining} units remain · listed at ${money(order.price)} per unit</p>
        <div class="field"><label>Quantity</label><input name="quantity" type="number" min="1" max="${order.remaining}" value="${order.remaining}" required></div>
        <div class="field"><label>Your price per unit (₹)</label><input name="price" type="number" min="0.01" step="0.01" required></div>`,
    "Send offer", async form => api(`/orders/${encodeURIComponent(orderId)}/offers`, {
        method: "POST", body: JSON.stringify({ quantity: form.get("quantity"), price: form.get("price") })
    }));
}

function counterModal(offerId) {
    const offer = state.data.offers.find(item => item.id === offerId);
    if (!offer) return;
    const order = state.data.orders.find(item => item.id === offer.orderId);
    openModal("Counteroffer", `
        <div class="field"><label>Quantity</label><input name="quantity" type="number" min="1" max="${order ? order.remaining : offer.quantity}" value="${offer.quantity}" required></div>
        <div class="field"><label>Counter price per unit (₹)</label><input name="price" type="number" min="0.01" step="0.01" value="${offer.price}" required></div>`,
    "Send counteroffer", async form => api(`/offers/${encodeURIComponent(offerId)}/action`, {
        method: "POST", body: JSON.stringify({ action: "COUNTER", quantity: form.get("quantity"), price: form.get("price") })
    }));
}

document.addEventListener("click", async event => {
    const pageButton = event.target.closest("[data-page]");
    if (pageButton) {
        state.page = pageButton.dataset.page;
        render();
        return;
    }
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const { action, id: recordId } = button.dataset;
    try {
        if (action === "new-order") return orderModal();
        if (action === "offer") return offerModal(recordId);
        if (action === "counter") return counterModal(recordId);
        if (action === "close-modal") return $("#modalRoot").innerHTML = "";
        if (action === "logout") {
            await api("/auth/logout", { method: "POST" });
            state.user = null;
            state.data = null;
            return loginView();
        }
        if (action === "cancel") {
            await api(`/orders/${encodeURIComponent(recordId)}/cancel`, { method: "POST" });
            await refresh();
            return toast("Order cancelled.");
        }
        if (["accept", "reject"].includes(action)) {
            await api(`/offers/${encodeURIComponent(recordId)}/action`, {
                method: "POST", body: JSON.stringify({ action: action.toUpperCase() })
            });
            await refresh();
            return toast(action === "accept" ? "Trade completed." : "Offer rejected.");
        }
    } catch (error) {
        toast(error.message, true);
    }
});

document.addEventListener("change", event => {
    if (event.target.id === "filterProduct") state.marketProduct = event.target.value;
    if (event.target.id === "filterSide") state.marketSide = event.target.value;
    if (event.target.id === "filterProduct" || event.target.id === "filterSide") render();
});

boot();

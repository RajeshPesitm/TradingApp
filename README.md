# Local Product Exchange

A locally hosted participant marketplace for trading predefined product variants
(for example, Mango 1 KG and Mango 3 KG). Participants can browse the market,
place buy and sell orders, negotiate through offers and counteroffers, and
complete trades against their wallet and stock balances.

## Feature scope

- Sign in or register as a participant; demo accounts are shown on the login
  screen (`trader1`, `trader2`, or `trader3`, password `password123`).
- Browse open buy and sell orders, filter by product and order side, and create
  orders for the available product variants.
- Buy orders require sufficient unreserved wallet funds. Sell orders require
  sufficient unreserved portfolio stock.
- Send, counter, accept, or reject offers. Accepting an offer transfers stock
  and money, records the transaction and ledger entries, and updates the order
  to `PARTIALLY_FILLED` or `SOLD`/`FILLED` when its remaining quantity reaches
  zero.
- Review wallet activity, open orders, offers, and a separate stock portfolio.

All trading balances are local demo data stored in JSON files under `data/`.
This is not a real-money exchange. Back up the data files before experimenting.

## Requirements

- Ubuntu 22.04 (or another Node.js-compatible operating system)
- Node.js 18 or newer
- Google Chrome or another modern browser

## Run

From the project directory:

```bash
npm install
npm start
```

Open [http://localhost:3000](http://localhost:3000) in Chrome and sign in with
one of the demo accounts listed above. The server listens on port `3000` by
default; set `PORT` to use another local port. Set `SESSION_SECRET` to a
private, randomly generated value when running outside a local demo. Set
`DATA_DIR` to use a separate directory for the JSON data files.

## Application structure

The server is split into focused CommonJS modules under `src/`:

- `src/app.js` configures Express middleware and mounts the API and static UI.
- `src/routes/` groups authentication, marketplace, orders, offers, and ledger
  endpoints.
- `src/services/trading.js` contains shared order, balance, reservation, and
  trade-settlement rules.
- `src/data/` defines the initial catalogue and JSON-file persistence.
- `src/middleware/` contains authentication, async-route, and error handling.
- `src/config.js` centralizes runtime configuration.

`server.js` remains the application entry point. The browser assets remain in
`public/`, and the default JSON data remains in `data/`.

## Test

Run the smoke and trading-flow tests:

```bash
npm test
```

The tests exercise the JSON-backed application using isolated temporary data;
they do not modify the demo data in `data/`.

## Review a trading flow

1. Sign in as `trader1` and inspect Dashboard, Market, Orders, Wallet, and
   Portfolio.
2. Use the Market filters to view, for example, open Mango sell orders or open
   Apple buy orders.
3. Place a buy order using available wallet funds, or a sell order using
   available stock. Attempting to exceed the available balance or stock is
   rejected.
4. Sign in as a different participant in another browser profile/session and
   submit an offer against the first participant's order.
5. Return to the order owner's session, review the offer, and accept it,
   counter it, or reject it. On acceptance, verify the remaining order
   quantity, participant wallets, stock portfolios, and transaction history.

## Data files

`data/products.json` and `data/product_variants.json` define the catalogue.
Participant accounts, wallets, portfolios, buy/sell orders, offers,
transactions, notifications, and their ledgers are stored in their
corresponding JSON files in `data/`.

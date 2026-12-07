const { withDataLock } = require("../data/store");

function asyncRoute(fn) {
    return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function lockedRoute(fn) {
    return asyncRoute((req, res) => withDataLock(() => fn(req, res)));
}

module.exports = { asyncRoute, lockedRoute };

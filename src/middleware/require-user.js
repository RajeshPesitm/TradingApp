const { read } = require("../data/store");

function userById(userId) {
    return read("participants").find(user => user.id === userId);
}

function requireUser(req, res, next) {
    const user = req.session.userId && userById(req.session.userId);
    if (!user) return res.status(401).json({ error: "Please sign in to continue." });
    req.user = user;
    next();
}

module.exports = { requireUser, userById };

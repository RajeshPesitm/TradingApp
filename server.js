const app = require("./src/app");
const { initData } = require("./src/data/store");
const { port } = require("./src/config");

if (require.main === module) {
    initData().then(() => {
        app.listen(port, () => console.log(`Server running at http://localhost:${port}`));
    }).catch(error => {
        console.error("Failed to initialize application data.", error);
        process.exitCode = 1;
    });
}

module.exports = { app, initData };

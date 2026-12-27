/**
 * Puppeteer is only published as an ES module, which Node can require and Jest cannot.
 * This loads the real one with Node itself, so the tests still make real PDF files.
 */
const { createRequire } = process.getBuiltinModule('module');

module.exports = createRequire(__filename)('puppeteer');

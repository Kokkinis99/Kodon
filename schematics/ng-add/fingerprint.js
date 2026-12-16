const { createHash } = require('node:crypto');

/**
 * Identifies what a file says, however it's formatted. The CLI runs the project's Prettier
 * over the files it adds, so spacing, quotes, commas and brackets don't count as a change.
 */
module.exports = (text) =>
  createHash('sha256').update(text.replace(/[\s'"`,;|()\\]/g, '')).digest('hex').slice(0, 12);

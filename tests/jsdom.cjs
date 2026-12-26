// jsdom n'expose pas TextDecoder / TextEncoder : on les ajoute à la fenêtre avant d'exécuter le bundle.
const { JSDOM } = require('jsdom');

module.exports.JSDOM = class extends JSDOM {
  constructor(html, options = {}) {
    super(html, options);
    this.window.TextDecoder ||= TextDecoder;
    this.window.TextEncoder ||= TextEncoder;
  }
};

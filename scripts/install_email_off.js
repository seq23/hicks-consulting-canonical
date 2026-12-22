'use strict';
/**
 * Keep contact links readable through Cloudflare, without switching compression off.
 *
 * Cloudflare's Email Address Obfuscation rewrites every address in a page (a visible
 * address and a mailto: href alike) into a /cdn-cgi/l/email-protection link that
 * only a script decodes. PR #41 stopped that with `Cache-Control: ... no-transform`
 * in _headers, but no-transform also tells Cloudflare not to touch the body at all,
 * so gzip/Brotli compression stopped too (Ahrefs "Not compressed", 206 pages,
 * 21 Dec 2026). Cloudflare's documented per-page opt-out is the HTML comment pair
 * <!--email_off--> ... <!--/email_off--> (developers.cloudflare.com/waf/tools/
 * scrape-shield/email-address-obfuscation), so this build step wraps each page's
 * content in it and _headers no longer carries no-transform. It wraps the whole
 * page, not each address, so a new address on any page is covered with no address
 * list to keep in step. Safe to run repeatedly. Rule 0: zero pages wrapped throws.
 */
const fs = require('fs');
const path = require('path');

const OPEN = '<!--email_off-->';
const CLOSE = '<!--/email_off-->';

function wrap(html) {
  if (html.includes(OPEN)) return html;
  const head = /<head\b[^>]*>/i.exec(html);
  const body = html.lastIndexOf('</body>');
  if (!head || body < 0 || body < head.index) return null;
  return html.slice(0, head.index + head[0].length) + OPEN + html.slice(head.index + head[0].length, body) + CLOSE + html.slice(body);
}

module.exports = function install(dist) {
  let wrapped = 0;
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(abs); continue; }
      if (!entry.name.endsWith('.html')) continue;
      const html = fs.readFileSync(abs, 'utf8');
      const next = wrap(html);
      if (next === null) continue;
      if (next !== html) fs.writeFileSync(abs, next);
      wrapped++;
    }
  })(dist);
  if (wrapped === 0) throw new Error('email-off: 0 pages wrapped, contact links would be obfuscated by Cloudflare');
  console.log(`email-off: ${wrapped} page(s)`);
  return wrapped;
};

module.exports.OPEN = OPEN;
module.exports.CLOSE = CLOSE;
module.exports.wrap = wrap;

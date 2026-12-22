'use strict';
// validate:email-off: contact links stay readable through Cloudflare AND the site stays compressible.
// Cloudflare rewrites addresses into /cdn-cgi/l/email-protection links unless the page wraps its
// content in <!--email_off-->; the old way to stop that (Cache-Control no-transform) also turned
// off gzip/Brotli, which Ahrefs reported as "Not compressed" on every page (21 Dec 2026).
// 1. _headers must not send no-transform. 2. Exercises the real installer on fixtures (a page with
// a mailto: link is wrapped, a page with no </body> is left alone, running twice changes nothing).
// 3. Every built page that carries a mailto: or an email-shaped address must sit inside the wrapper.
// Rule 0: zero pages, or zero pages with an address, fails.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { fail } = require('../validation/protocol');
const install = require('../../scripts/install_email_off');
const { OPEN, CLOSE } = install;

try {
  const headers = fs.readFileSync(path.join(process.cwd(), '_headers'), 'utf8');
  const directives = headers.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  assert.ok(!/no-transform/i.test(directives), '_headers sends Cache-Control no-transform: Cloudflare then skips gzip/Brotli for every page. Wrap contact links in <!--email_off--> instead (scripts/install_email_off.js).');

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'hicks-email-off-'));
  try {
    const page = '<html><head><title>x</title></head><body><a href="mailto:a@example.org">a@example.org</a></body></html>';
    fs.mkdirSync(path.join(temp, 'contact'));
    fs.writeFileSync(path.join(temp, 'contact/index.html'), page);
    fs.writeFileSync(path.join(temp, 'broken.html'), '<p>no head or body</p>');
    assert.equal(install(temp), 1, 'installer must wrap the one real page and skip the fragment');
    const once = fs.readFileSync(path.join(temp, 'contact/index.html'), 'utf8');
    assert.ok(once.indexOf(OPEN) < once.indexOf('mailto:') && once.indexOf('mailto:') < once.indexOf(CLOSE), 'fixture mailto: must sit between the markers');
    install(temp);
    assert.equal(fs.readFileSync(path.join(temp, 'contact/index.html'), 'utf8'), once, 'installer is not idempotent');
    assert.equal(fs.readFileSync(path.join(temp, 'broken.html'), 'utf8'), '<p>no head or body</p>', 'a fragment must be left untouched');
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }

  const dist = path.join(process.cwd(), 'dist');
  assert.ok(fs.existsSync(dist), 'dist/ does not exist. Run `npm run build` before this check; it governs the built site.');
  let pages = 0, withAddress = 0;
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.html')) continue;
      pages++;
      const html = fs.readFileSync(full, 'utf8');
      const rel = path.relative(dist, full);
      const open = html.indexOf(OPEN), close = html.lastIndexOf(CLOSE);
      assert.ok(open >= 0 && close > open, `email-off: ${rel} is not wrapped in ${OPEN}`);
      if (/mailto:|[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(html)) withAddress++;
    }
  })(dist);
  assert.ok(pages > 0, 'email-off: dist/ has no pages, nothing was checked');
  assert.ok(withAddress > 0, 'email-off: no built page carries an address, so the contact links this guards are gone or the check is blind');
  console.log(`email-off OK: ${pages} page(s) wrapped, ${withAddress} carrying an address, _headers has no no-transform`);
} catch (error) {
  fail(`email-off: ${error.message}`);
}

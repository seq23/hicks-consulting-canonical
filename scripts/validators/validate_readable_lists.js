#!/usr/bin/env node
'use strict';
// A series of questions is a list, and a paragraph is published once.
//
// The search check found "pause long enough to ask three things: Is this mine?
// Do I have capacity? What would a clean yes or no sound like?" set as one run of
// prose on published resources, and some pages carried the same paragraph twice
// in a row. Both are page-shape defects: the words are right, the markup is not.
//
// Structure only: a paragraph that announces with a colon and then runs three or
// more questions inline, and two identical paragraphs side by side. Nothing here
// judges what a page says.

const fs = require('fs');
const path = require('path');
const { fail } = require('../../_ops/validation/protocol');

const ROOT = path.resolve(__dirname, '../..');
const PAGES = path.join(ROOT, 'pages');

const PARAGRAPH = /<p(?:\s[^>]*)?>((?:(?!<\/p>)[\s\S])*)<\/p>/g;
const INLINE_SERIES = /:\s*(?:[^?.!:]{3,}\?\s+){2,}[^?.!:]{3,}\?/;
const REPEATED = /(<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S]){60,}<\/p>(?:\s*<ul(?:\s[^>]*)?>(?:(?!<\/ul>)[\s\S])*<\/ul>)?)\s*\1/;

const offenders = [];
let scanned = 0;
(function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) { walk(abs); continue; }
    if (!entry.name.endsWith('.html')) continue;
    scanned += 1;
    const html = fs.readFileSync(abs, 'utf8');
    const rel = path.relative(ROOT, abs);
    const series = [...html.matchAll(PARAGRAPH)].some((m) => INLINE_SERIES.test(m[1].replace(/<[^>]+>/g, '')));
    if (series) offenders.push(`${rel} :: a question series runs inside one paragraph; make it a <ul>`);
    if (REPEATED.test(html)) offenders.push(`${rel} :: the same paragraph is printed twice in a row`);
  }
})(PAGES);

// A scan of nothing must never read as a pass.
if (!scanned) fail('examined-no-pages: 0 HTML files under pages/; the scan surface moved or emptied.');

if (offenders.length) {
  const lines = [`${offenders.length} readability defect(s) on published pages.`];
  for (const o of offenders.slice(0, 15)) lines.push(`- ${o}`);
  if (offenders.length > 15) lines.push(`- ...and ${offenders.length - 15} more`);
  fail(lines.join('\n'));
}
// New pages are born through the resource renderer, so it has to do both itself.
const repeat = 'Small repetitions teach more than dramatic promises do.';
import('../autonomy/lib/render_resource.mjs').then(({ renderResourceHtml }) => {
  const html = renderResourceHtml({
    draft: {
      title: 'Answering a new request calmly',
      description: 'A short test description that is long enough to read like a real page summary for one reader.',
      sections: [{ heading: 'H', body: `Pause long enough to ask three things: Is this mine? Do I have capacity? What would a clean no sound like?\n\n${repeat}\n\n${repeat}` }],
    },
    route: '/resources/insights/test/', contentType: 'insight', scheduledAt: new Date().toISOString(),
  });
  const section = html.match(/<section class="resource-section"><h2>H<\/h2>[\s\S]*?<\/section>/)?.[0] || '';
  const items = (section.match(/<li>/g) || []).length;
  const prints = section.split(repeat).length - 1;
  if (items !== 3 || prints !== 1) fail(`the resource renderer made ${items} list item(s) from 3 questions and printed a repeated paragraph ${prints} time(s).`);
  console.log(`Readable lists: ${scanned} published pages, no inline question series and no repeated paragraph; the renderer lists a series and prints a repeat once.`);
}).catch((error) => fail(`the resource renderer could not be checked: ${error.message}`));

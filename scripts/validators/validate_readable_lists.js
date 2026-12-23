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
//
// The renderer also lists a semicolon, quoted or short-word series after a colon
// and a run of "Word: ..." paragraphs. Pages repaired by hand are pinned below:
// each named part must still be a list item.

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

const BOUNDARY = 'what-boundary-problems-really-sound-like-in-professional-women';
const PINNED = {
  [`articles/${BOUNDARY}`]: ['“I can squeeze it in”', 'being flexible', 'access', '“No problem,” before checking capacity', 'health details', 'who has authority', 'response times', 'Then decide how you will respond when the rule is ignored.'],
  [`insights/${BOUNDARY}-next-step-reflection`]: ['one recurring access problem', 'calendar', 'what was requested', 'a direct message', 'move requests to email', '“I cannot commit until we choose what moves”'],
  [`insights/${BOUNDARY}-what-this-looks-like-i`]: ['answering after hours', 'require an agenda', 'delayed send', 'what you will review', 'acknowledge the concern'],
  'guides/boundaries-people-pleasing-and-the-fear-of-letting-people-down': ['<strong>Notice:</strong> Identify the trigger, the automatic response, and the immediate relief it provides.', 'processing and symptom impact may call for therapy', 'hidden resentment', 'a shorter recovery time'],
};
for (const [route, parts] of Object.entries(PINNED)) {
  const file = path.join(PAGES, 'resources', route, 'index.html');
  if (!fs.existsSync(file)) { offenders.push(`${route} :: the pinned page is gone`); continue; }
  const html = fs.readFileSync(file, 'utf8');
  for (const part of parts) {
    if (!html.includes(`<li>${part}</li>`)) offenders.push(`${route} :: "${part.replace(/<[^>]+>/g, '')}" is no longer a list item`);
  }
}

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
  const born = (body) => renderResourceHtml({
    draft: {
      title: 'Answering a new request calmly',
      description: 'A short test description that is long enough to read like a real page summary for one reader.',
      sections: [{ heading: 'H', body }],
    },
    route: '/resources/insights/test/', contentType: 'insight', scheduledAt: new Date().toISOString(),
  }).match(/<section class="resource-section"><h2>H<\/h2>([\s\S]*?)<\/section>/)?.[1] || '';
  const series = {
    'a semicolon series': ['Common phrases include: yes, at once; fine, if I must; sure, whatever; and no problem. That is the habit.', 4],
    'a quoted series': ['Options include: “I cannot, not this week,” “I can review two pages,” or “I am away; write tomorrow.” Practice helps.', 3],
    'a short-word series': ['Choose one category: calendar, money, emotional labor, or home. Write it down.', 4],
    'a labelled run': ['Notice: the trigger.\n\nName: the cost.\n\nPractice: one response.', 3],
  };
  for (const [name, [body, want]] of Object.entries(series)) {
    const out = born(body);
    const made = (out.match(/<li>[^<]+<\/li>/g) || []).length;
    const words = (text) => text.replace(/<[^>]+>/g, ' ').replace(/[,;]/g, '').split(/\s+/).filter(Boolean).join(' ');
    if (made !== want || words(out) !== words(body)) fail(`the resource renderer made ${made} list item(s), not ${want}, from ${name}, or changed its words.`);
  }
  for (const prose of [
    'Here is the truth: when you are tired, your patience thins, and that is normal.',
    'A concise boundary can be respectful: “I cannot take that on this week.” More context is not always required.',
    'Hours: Monday to Thursday; Friday until noon.',
    'They say they are being flexible, helping the team, protecting a relationship, or handling something quickly.',
    'Notice: the trigger.\n\nName: the cost.',
  ]) {
    if (/<[uo]l/.test(born(prose))) fail(`the resource renderer turned an ordinary paragraph into a list: ${prose}`);
  }
  console.log(`Readable lists: ${scanned} published pages, no inline question series and no repeated paragraph; ${Object.keys(PINNED).length} repaired pages keep their lists; the renderer lists a series, leaves prose alone and prints a repeat once.`);
}).catch((error) => fail(`the resource renderer could not be checked: ${error.message}`));

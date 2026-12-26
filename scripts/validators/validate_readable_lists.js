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
// The renderer also lists a semicolon or quoted series after a colon and a run of
// "Word: ..." paragraphs. Steps, sample phrases and real choices go in a list; a
// short run of nouns stays in the sentence and never fails a page. Lists repaired
// by hand are pinned below, one part each.

const fs = require('fs');
const path = require('path');
const { fail } = require('../../_ops/validation/protocol');

const ROOT = path.resolve(__dirname, '../..');
const PAGES = path.join(ROOT, 'pages');

const PARAGRAPH = /<p(?:\s[^>]*)?>((?:(?!<\/p>)[\s\S])*)<\/p>/g;
const INLINE_SERIES = /:\s*(?:[^?.!:]{3,}\?\s+){2,}[^?.!:]{3,}\?/;
const REPEATED = /(<p(?:\s[^>]*)?>(?:(?!<\/p>)[\s\S]){60,}<\/p>(?:\s*<ul(?:\s[^>]*)?>(?:(?!<\/ul>)[\s\S])*<\/ul>)?)\s*\1/;

// Stock sentences that carried a series of three or more across many posts.
const STOCK_SERIES = /(?:Common signs include|the impact may include|It can be a shorter recovery time,|You may become the person who|spread across domains:)\s+[^.:]*,/;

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
    if ([...html.matchAll(PARAGRAPH)].some((m) => STOCK_SERIES.test(m[1]))) offenders.push(`${rel} :: a series of signs, costs or habits runs inside one sentence; make it a list`);
    if (REPEATED.test(html)) offenders.push(`${rel} :: the same paragraph is printed twice in a row`);
  }
})(PAGES);

const BOUNDARY = 'what-boundary-problems-really-sound-like-in-professional-women';
const PINNED = {
  [`articles/${BOUNDARY}`]: ['“I can squeeze it in”', '“No problem,” before checking capacity', 'who has authority', 'Then decide how you will respond when the rule is ignored.'],
  [`insights/${BOUNDARY}-next-step-reflection`]: ['calendar', 'what was requested', '“I cannot commit until we choose what moves”'],
  [`insights/${BOUNDARY}-how-it-shows-up-in-wor`]: ['Ask which priority should move.', 'who must be informed', 'taking a brief walk', 'giving clear feedback'],
  [`insights/${BOUNDARY}-what-this-looks-like-i`]: ['require an agenda', 'delayed send', 'what you will review', 'acknowledge the concern'],
  'guides/boundaries-people-pleasing-and-the-fear-of-letting-people-down': ['<strong>Notice:</strong> Identify the trigger, the automatic response, and the immediate relief it provides.', 'Processing and symptom impact may call for therapy'],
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
  const ul = (items) => `<ul class="resource-checklist">${items.map((item) => `<li>${item}</li>`).join('')}</ul>`;
  const series = {
    'a semicolon series': ['Common phrases include: yes, at once; fine, if I must; sure, whatever; and no problem. That is the habit.',
      `<p>Common phrases include:</p>${ul(['yes, at once', 'fine, if I must', 'sure, whatever', 'no problem.'])}<p>That is the habit.</p>`],
    'a quoted series': ['Options include: “I cannot, not this week,” “I can review two pages,” or “I am away; write tomorrow.” Practice helps.',
      `<p>Options include:</p>${ul(['“I cannot, not this week”', '“I can review two pages”', '“I am away; write tomorrow.”'])}<p>Practice helps.</p>`],
    'a labelled run': ['Notice: the trigger.\n\nName: the cost.\n\nPractice: one response.',
      ul(['Notice: the trigger.', 'Name: the cost.', 'Practice: one response.'])],
  };
  for (const [name, [body, want]] of Object.entries(series)) {
    const out = born(body).trim();
    if (out !== want) fail(`the resource renderer made the wrong list from ${name}: ${out}`);
  }
  for (const prose of [
    'Here is the truth: when you are tired, your patience thins, and that is normal.',
    'A concise boundary can be respectful: “I cannot take that on this week.” More context is not always required.',
    'Hours: Monday to Thursday; Friday until noon.',
    'They say they are being flexible, helping the team, protecting a relationship, or handling something quickly.',
    'Choose one category: calendar, money, emotional labor, or home. Write it down.',
    'Notice: the trigger.\n\nName: the cost.',
  ]) {
    if (/<[uo]l/.test(born(prose))) fail(`the resource renderer turned an ordinary paragraph into a list: ${prose}`);
  }
  console.log(`Readable lists: ${scanned} published pages, no inline question series and no repeated paragraph; ${Object.keys(PINNED).length} repaired pages keep their lists; the renderer lists a series, leaves prose alone and prints a repeat once.`);
}).catch((error) => fail(`the resource renderer could not be checked: ${error.message}`));

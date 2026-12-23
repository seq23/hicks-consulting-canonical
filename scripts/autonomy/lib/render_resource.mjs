import fs from 'node:fs';
import path from 'node:path';
import { ROOT, routeToSourceFile, writeTextAtomic } from './io.mjs';
import { normalizeContentType } from './cadence.mjs';
import { createRequire } from 'node:module';

// One definition of <title> and meta description, shared with the repair script
// and the validator (scripts/lib/search_metadata.js). A new page cannot be born
// with a chopped title or a description cut mid-word.
const searchMetadata = createRequire(import.meta.url)('../../lib/search_metadata.js');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

// "Ask three things: Is this mine? Do I have capacity? ..." is a list, not prose:
// the lead stays a paragraph, the parts become items, the words are unchanged.
// Only series the punctuation itself spells out after a colon are split here; the
// writers are told to put every other list in `bullets`.
const INLINE_SERIES = /^([^?]*?:)\s*((?:[^?.!:]{3,}\?\s+){2,}[^?.!:]{3,}\?)\s*([\s\S]*)$/;
// lead, then the rest of that one sentence (a quoted part keeps its own full stops), then what follows.
const COLON_SENTENCE = /^([^:“”]*:)\s+((?:“[^”]*[^.?!”]”|“[^”]*[.?!]”(?!\s+[A-Z“]|$)|[^.?!“”])+(?:“[^”]*[.?!]”|[.?!])?)(?=\s|$)\s*([\s\S]*)$/;
const QUOTED_PART = /(?:(?:and|or)\s+)?“[^”]*”/g;

function seriesParts(sentence) {
  const semicolons = sentence.split(/;\s+/);
  if (!sentence.includes('“') && semicolons.length >= 4) return semicolons;
  const quoted = sentence.match(QUOTED_PART) || [];
  if (quoted.length >= 3 && !sentence.replace(QUOTED_PART, '').replace(/[\s,.?!]/g, '')) return quoted;
  // Four or more, all but the last a few words: fewer or longer is often two clauses of one thought.
  const commas = sentence.split(/,\s+/);
  const short = commas.slice(0, -1).every((part) => part.split(/\s+/).length <= 4);
  if (!sentence.includes('“') && commas.length >= 4 && short && /^(?:and|or)\s/.test(commas.at(-1))) return commas;
  return null;
}

// Three or more paragraphs in a row that each open "Word: ..." are one list.
const LABELLED = /^[A-Z][a-z]+: \S/;

function list(items) {
  return `<ul class="resource-checklist">${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`;
}

function paragraph(text) {
  let lead, items, rest;
  const questions = text.match(INLINE_SERIES);
  if (questions) {
    [, lead, , rest] = questions;
    items = questions[2].match(/[^?]+\?/g).map((question) => question.trim());
  } else {
    const sentence = text.match(COLON_SENTENCE);
    const parts = sentence && seriesParts(sentence[2]);
    if (!parts) return `<p>${escapeHtml(text)}</p>`;
    [, lead, , rest] = sentence;
    items = parts.map((part) => part.trim().replace(/[,;]$/, '').replace(/,”$/, '”'));
  }
  return `<p>${escapeHtml(lead)}</p>${list(items)}${rest ? paragraph(rest.trim()) : ''}`;
}

function paragraphize(value) {
  const parts = String(value || '').split(/\n{2,}/).map((part) => part.trim())
    // A paragraph repeated back to back is printed once.
    .filter((part, index, all) => part && part !== all[index - 1]);
  let html = '';
  for (let i = 0; i < parts.length;) {
    let end = i;
    while (end < parts.length && LABELLED.test(parts[end])) end += 1;
    if (end - i >= 3) { html += list(parts.slice(i, end)); i = end; } else { html += paragraph(parts[i]); i += 1; }
  }
  return html;
}

function shell() {
  const template = path.join(ROOT, 'pages', 'resources', 'articles', 'why-high-achieving-women-sometimes-mistake-numbness-for-maturity', 'index.html');
  const html = fs.readFileSync(template, 'utf8');
  const header = html.match(/<header[\s\S]*?<\/header>/i)?.[0];
  const footer = html.match(/<footer[\s\S]*?<\/footer>/i)?.[0];
  if (!header || !footer) throw new Error('Unable to extract public site shell for autonomous resource rendering.');
  return { header, footer };
}

function typeLabel(type) {
  return ({ insights: 'Insights', articles: 'Articles', guides: 'Guides', 'white-papers': 'White Papers' })[type] || 'Resources';
}

export function renderResourceHtml({ draft, route, contentType, scheduledAt, publishedAt }) {
  const type = normalizeContentType(contentType);
  const label = typeLabel(type);
  const canonical = `https://www.hicksconsulting.org${route}`;
  // The date shown is the day the page goes live (publishedAt at release), never a backdated slot date.
  const publishDate = new Date(publishedAt || scheduledAt).toISOString().slice(0, 10);
  const { header, footer } = shell();
  const sections = (draft.sections || []).map((section) => {
    const bullets = Array.isArray(section.bullets) && section.bullets.length ? `<ul class="resource-checklist">${section.bullets.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>` : '';
    return `<section class="resource-section"><h2>${escapeHtml(section.heading)}</h2>${paragraphize(section.body)}${bullets}</section>`;
  }).join('');
  const links = (draft.internalLinks || []).map((link) => (typeof link === 'string' ? { href: link } : link || {})).filter((link) => /^\//.test(link.href || '')).map((link) => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.title || link.href.replace(/^\/|\/$/g, '').replaceAll('-', ' ') || 'Hicks Consulting')}</a></li>`).join('');
  // Engine-written posts (scripts/publishing/write_calendar_slots.mjs) carry a visible FAQ and one FAQPage block.
  const faqItems = (draft.faq || []).filter((f) => f && f.q && f.a);
  const faqHtml = faqItems.length ? `<section class="resource-section resource-faq"><h2>Frequently asked questions</h2>${faqItems.map((f) => `<h3>${escapeHtml(f.q)}</h3><p>${escapeHtml(f.a)}</p>`).join('')}</section>` : '';
  const faqSchema = faqItems.length ? { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqItems.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })) } : null;
  const sources = (draft.sources || []).filter((source) => /^https:\/\//i.test(typeof source === 'string' ? source : source?.url || '')).map((source) => {
    const url = typeof source === 'string' ? source : source.url;
    const title = typeof source === 'string' ? source : source.title || source.url;
    return `<li><a href="${escapeHtml(url)}" rel="noopener noreferrer" target="_blank">${escapeHtml(title)}</a></li>`;
  }).join('');
  const related = (links || sources) ? `<section class="resource-section"><h2>${escapeHtml(draft.relatedHeading || 'Related support and sources')}</h2>${links ? `<ul class="resource-links">${links}</ul>` : ''}${sources ? `<ul class="resource-links">${sources}</ul>` : ''}</section>` : '';
  // Was .slice(0, 165): a character cut that ended descriptions mid-word
  // ("... move forward with more cla."). Now fitted at a sentence or clause
  // boundary from the draft's own copy, and refused when nothing fits.
  const description = searchMetadata.fitDescription([
    draft.description, draft.shortAnswer,
    ...(draft.sections || []).flatMap((section) => String(section.body || '').split(/\n{2,}/)),
  ]);
  if (!description) {
    throw new Error(`No ${searchMetadata.DESC_MIN}-${searchMetadata.DESC_MAX} character whole-sentence description can be drawn from the draft for ${route}.`);
  }
  // An engine-written sibling with its own angle has no hand-made short form; it brings its own (titleLead).
  const pageTitle = searchMetadata.searchTitle(draft.title) || (draft.titleLead ? searchMetadata.searchTitle(draft.titleLead) : null);
  if (!pageTitle) {
    throw new Error(`No ${searchMetadata.TITLE_MIN}-${searchMetadata.TITLE_MAX} character whole-phrase <title> for "${draft.title}"; add a short form to data/search/title_short_forms.json.`);
  }
  const schema = {
    '@context': 'https://schema.org', '@type': 'Article', headline: draft.title, description,
    mainEntityOfPage: canonical, datePublished: publishDate, dateModified: publishDate,
    author: { '@type': 'Person', name: 'Monika Hicks, LCSW', url: 'https://www.hicksconsulting.org/about/' },
    publisher: { '@type': 'Organization', name: 'Hicks Consulting', url: 'https://www.hicksconsulting.org/', logo: { '@type': 'ImageObject', url: 'https://www.hicksconsulting.org/assets/hicks-consulting-logo-full.png' } },
    image: 'https://www.hicksconsulting.org/assets/hicks-consulting-logo-full.png'
  };
  const breadcrumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://www.hicksconsulting.org/' },
    { '@type': 'ListItem', position: 2, name: 'Resources', item: 'https://www.hicksconsulting.org/resources/' },
    { '@type': 'ListItem', position: 3, name: label, item: `https://www.hicksconsulting.org/resources/${type}/` },
    { '@type': 'ListItem', position: 4, name: draft.title, item: canonical }
  ] };
  return `<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"/><meta content="width=device-width, initial-scale=1" name="viewport"/><title>${escapeHtml(pageTitle)}</title><meta content="${escapeHtml(description)}" name="description"/><link href="${canonical}" rel="canonical"/><meta property="og:type" content="article"/><meta property="og:site_name" content="Hicks Consulting"/><meta property="og:title" content="${escapeHtml(pageTitle)}"/><meta property="og:description" content="${escapeHtml(description)}"/><meta property="og:url" content="${canonical}"/><meta property="og:image" content="https://www.hicksconsulting.org/assets/hicks-consulting-logo-full.png"/><meta name="twitter:card" content="summary_large_image"/><meta name="twitter:title" content="${escapeHtml(pageTitle)}"/><meta name="twitter:description" content="${escapeHtml(description)}"/><meta name="twitter:image" content="https://www.hicksconsulting.org/assets/hicks-consulting-logo-full.png"/><script type="application/ld+json">${JSON.stringify(breadcrumbs)}</script><script type="application/ld+json">${JSON.stringify(schema)}</script>${faqSchema ? `<script type="application/ld+json">${JSON.stringify(faqSchema)}</script>` : ''}<script>try{var t=localStorage.getItem('hicks-theme');if(t==='dark'){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}</script><link rel="icon" type="image/png" href="/assets/favicon.png"/><link rel="apple-touch-icon" href="/assets/apple-touch-icon.png"/><link href="/assets/css/styles.css" rel="stylesheet"/><script defer src="/assets/js/site.js"></script></head><body>${header}<main><section class="hero sub-hero"><div class="container narrow"><p class="eyebrow">${label}</p><h1>${escapeHtml(draft.title)}</h1><p class="resource-author-credit">Author: Monika Hicks, LCSW · <a href="/about/">Read bio</a> · <time datetime="${publishDate}">${new Date(`${publishDate}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</time></p><div class="short-answer">${escapeHtml(draft.shortAnswer)}</div>${draft.callout ? `<p class="notice resource-callout">${escapeHtml(draft.callout)}</p>` : ''}</div></section><section class="section"><div class="container narrow article-body">${sections}${faqHtml}${related}<aside class="resource-author-box"><p class="eyebrow">About the author</p><h2><a href="/about/">Monika Hicks, LCSW</a></h2><p>Monika Hicks is a Black woman therapist, licensed clinical social worker, and founder of Hicks Consulting. She provides virtual therapy to eligible clients in Memphis and across Tennessee, along with coaching, groups, consulting, and organizational training.</p></aside><div class="notice"><strong>Informational note:</strong> ${escapeHtml(draft.disclaimer || 'This resource is educational and does not replace therapy, diagnosis, crisis care, or individualized medical advice. If you are in crisis or thinking about harming yourself, call or text 988, the Suicide and Crisis Lifeline, at any time.')}</div></div></section></main>${footer}</body></html>\n`;
}

export function writeResource({ draft, route, contentType, scheduledAt, publishedAt }) {
  const relative = routeToSourceFile(route);
  writeTextAtomic(relative, renderResourceHtml({ draft, route, contentType, scheduledAt, publishedAt }));
  return relative;
}

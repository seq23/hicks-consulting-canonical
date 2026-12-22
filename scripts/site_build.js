const fs = require('fs');
const path = require('path');

const root = process.cwd();
const dist = path.join(root, 'dist');
const pages = path.join(root, 'pages');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'data', 'admin', 'content_manifest.json'), 'utf8'));
const siteConfig = JSON.parse(fs.readFileSync(path.join(root, 'data', 'system', 'config.json'), 'utf8'));
const canonicalDomain = (siteConfig.canonicalDomain || 'https://www.hicksconsulting.org').replace(/\/$/, '');

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function removeRecursive(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function slugToDistPath(slug) {
  const clean = slug.replace(/^\//, '').replace(/\/$/, '');
  if (!clean) return dist;
  return path.join(dist, clean);
}

function sourcePathForRoute(route) {
  const clean = route.replace(/^\//, '').replace(/\/$/, '');
  return path.join(pages, clean, 'index.html');
}

function previewDistPathForRoute(route) {
  const clean = route.replace(/^\//, '').replace(/\/$/, '');
  return path.join(dist, 'preview', clean, 'index.html');
}

function preparePreviewHtml(html, item) {
  let out = html;
  if (!/name=["']robots["']/i.test(out)) {
    out = out.replace('<head>', '<head><meta name="robots" content="noindex,nofollow"/>');
  }
  out = out.replace(/<link href="https:\/\/www\.hicksconsulting\.org[^"]*" rel="canonical"\/>/, `<link href="${canonicalDomain}${item.publicPath || item.slug}" rel="canonical"/>`);
  const readerState = item.status === 'published'
    ? 'This is on your website now.'
    : item.status === 'revoked'
      ? 'This is not on your website. You are reading a copy.'
      : 'This is not on your website yet. You are reading a copy, so you can decide about it.';
  const banner = `<div class="notice preview-notice"><strong>Your copy.</strong> ${readerState}</div>`;
  out = out.replace('<main', `${banner}<main`);
  return out;
}

function copyPreviewForItem(item) {
  const route = item.publicPath || item.slug;
  if (!route || !route.startsWith('/resources/')) return;
  const src = sourcePathForRoute(route);
  if (!fs.existsSync(src)) return;
  const dest = previewDistPathForRoute(route);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const html = fs.readFileSync(src, 'utf8');
  fs.writeFileSync(dest, preparePreviewHtml(html, item));
}

function injectPersonSchema() {
  const schemaPath = path.join(root, 'data', 'entities', 'person_schema.json');
  const aboutPath = path.join(dist, 'about', 'index.html');
  if (!fs.existsSync(schemaPath) || !fs.existsSync(aboutPath)) return;
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  let html = fs.readFileSync(aboutPath, 'utf8');
  const marker = '<script id="monika-person-schema" type="application/ld+json">';
  if (html.includes(marker)) return;
  const payload = `${marker}${JSON.stringify(schema)}</script>`;
  html = html.replace('</head>', `${payload}</head>`);
  fs.writeFileSync(aboutPath, html);
}

function injectOrganizationSchema() {
  const schemaPath = path.join(root, 'data', 'entities', 'org_schema.json');
  const homePath = path.join(dist, 'index.html');
  if (!fs.existsSync(schemaPath) || !fs.existsSync(homePath)) return;
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  let html = fs.readFileSync(homePath, 'utf8');
  const payload = `<script id="hicks-organization-schema" type="application/ld+json">${JSON.stringify(schema)}</script>`;
  const legacyOrganization = /<script type="application\/ld\+json">\{"@context":"https:\/\/schema\.org","@type":"Organization"[\s\S]*?<\/script>/;
  if (html.includes('id="hicks-organization-schema"')) return;
  if (legacyOrganization.test(html)) {
    html = html.replace(legacyOrganization, payload);
  } else {
    html = html.replace('</head>', `${payload}</head>`);
  }
  fs.writeFileSync(homePath, html);
}

// The canonical organization node existed on exactly one page (the home page),
// so 30 of the 95 sitemap URLs carried no organization-family node at all and
// the other 64 carried only an anonymous `publisher` blank node inside their
// Article schema - never the same entity twice. This walks every rendered page
// and stamps the one canonical `#organization` node from
// data/entities/org_schema.json into the static HTML, so every URL resolves the
// publisher blank nodes to a single identified entity.
//
// It runs at build time against dist/ rather than editing pages/ because dist/
// is wiped and rebuilt on every `npm run build`: a JSON-LD block written into
// dist/ by hand would not survive, and one copied into all 266 page sources
// would drift the moment the org facts changed. Injecting from the single data
// file keeps one source of truth. The result is inert static markup in the
// shipped HTML - not client-side JS - so crawlers see it without executing
// anything.
// A post, never a hub or a core page: /resources/<section>/<slug>/ or /questions/<slug>/.
function isPublishedPost(route) {
  return /^(resources\/(insights|articles|guides|white-papers)|questions)\/[^/]+\/index\.html$/.test(route);
}

// Two validation errors in the shared node: openingHoursSpecification is not an
// Organization property (it moves to ContactPoint.hoursAvailable), and Google
// requires a name on ProfilePage.mainEntity. Applied to posts only: changes to
// core pages wait for the client's approval (sites.json owner_approval).
function repairOrganizationForPost(schema) {
  const { openingHoursSpecification: hours, ...org } = schema;
  if (hours) org.contactPoint = { '@type': 'ContactPoint', contactType: 'appointments', email: org.email, hoursAvailable: hours };
  org.subjectOf = (org.subjectOf || []).map((item) => item['@type'] === 'ProfilePage'
    ? { ...item, mainEntity: { '@type': 'Organization', '@id': org['@id'], name: org.name } }
    : item);
  return org;
}

function injectOrganizationSchemaSitewide() {
  const schemaPath = path.join(root, 'data', 'entities', 'org_schema.json');
  if (!fs.existsSync(schemaPath)) return;
  const schema = JSON.parse(fs.readFileSync(schemaPath, 'utf8'));
  const tag = (node) => `<script id="hicks-organization-schema" type="application/ld+json">${JSON.stringify(node)}</script>`;
  const payload = tag(schema);
  const postPayload = tag(repairOrganizationForPost(schema));
  let stamped = 0;
  const skip = new Set(['admin', 'preview', 'assets', 'data']);
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (skip.has(entry.name) && path.dirname(full) === dist) continue;
        walk(full);
      } else if (entry.name.endsWith('.html')) {
        const html = fs.readFileSync(full, 'utf8');
        // Never inject twice, and never displace an existing block: the home
        // page is already handled by injectOrganizationSchema() above.
        if (html.includes('id="hicks-organization-schema"')) continue;
        if (!html.includes('</head>')) continue;
        const route = path.relative(dist, full).split(path.sep).join('/');
        fs.writeFileSync(full, html.replace('</head>', `${isPublishedPost(route) ? postPayload : payload}</head>`));
        stamped++;
      }
    }
  })(dist);
  console.log(`organization schema: stamped ${stamped} additional page(s)`);
}

copyRecursive(pages, dist);
// Search-loop question pages (seq23/search-loop, owner ruling 1 Nov 2026). The
// shared engine writes them to questions/ at the repo root; they are off-menu
// (never in the nav), reached through their Related questions blocks, the
// /questions/ hub generated below, the sitemap and IndexNow.
copyRecursive(path.join(root, 'questions'), path.join(dist, 'questions'));
copyRecursive(path.join(root, 'assets'), path.join(dist, 'assets'));
copyRecursive(path.join(root, 'data'), path.join(dist, 'data'));
['robots.txt','_headers','_redirects','llms.txt','answers.json','coverage.json','indexnow.txt','site.webmanifest','0ccfc65ebb714f0a804be19ff50c9be4.txt'].forEach(file => {
  copyRecursive(path.join(root, file), path.join(dist, file));
});

// Browsers and Lighthouse ask for these at the ROOT, not under /assets/, whatever
// the <link> tags say: /favicon.ico is requested by every browser with no tag at
// all, and /apple-touch-icon.png by iOS when it adds a page to the home screen.
// All three answered 404 on 25 Oct 2026. They are copied from assets/ rather
// than committed twice, so the icon has one source of truth.
[['favicon.ico', 'favicon.ico'], ['apple-touch-icon.png', 'apple-touch-icon.png']].forEach(([from, to]) => {
  copyRecursive(path.join(root, 'assets', from), path.join(dist, to));
});
injectPersonSchema();
injectOrganizationSchema();

// A preview for every piece, including the live ones and the ones that came down.
//
// Previews were only built for unpublished items, so on /admin/ the pieces that
// had been taken off the site had nowhere to go and the row read "Preview: not
// generated". Those 54 items sorted to the top of the list, which made the whole
// page look like previews were broken when they were only missing for the group
// that had none by design. The client cannot decide about writing she cannot
// read, so every route she can see now resolves to something.
for (const item of manifest.filter(item => item.validationPassed === true && item.slug.startsWith('/resources/'))) {
  copyPreviewForItem(item);
}

const publishedResourceSlugs = new Set(
  manifest
    .filter(item => item.validationPassed === true && item.status === 'published' && item.slug.startsWith('/resources/'))
    .map(item => item.slug.replace(/\/$/, '/'))
);

for (const item of manifest.filter(item => item.slug.startsWith('/resources/') && item.slug !== '/resources/')) {
  const normalized = item.slug.replace(/\/$/, '/');
  if (!publishedResourceSlugs.has(normalized)) {
    removeRecursive(slugToDistPath(normalized));
  }
}

// The section indexes are generated, not hand-maintained.
//
// pages/resources/<section>/index.html used to carry its listing as literal
// markup, which meant publishing a page and listing it were two separate acts and
// only one of them was automated. On 2026-08-29 two items were released and went
// live with no link from /resources/insights/ at all - reachable only by knowing
// the URL. For unattended publishing that is a silent failure: the cron reports
// success, the page exists, the sitemap has it, and no reader can find it.
//
// So the listing is derived from the same manifest that decides what ships. A
// published item cannot be missing from its own index, and a pruned one cannot
// linger in it, because both facts come from one source.
//
// It rewrites dist/ rather than pages/, for the same reason
// injectOrganizationSchemaSitewide() does: dist/ is wiped and rebuilt every run,
// so generated markup belongs there, and the page source stays the hand-authored
// hero, copy and footer that surround the list.
function renderSectionIndexes() {
  const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  let total = 0;
  for (const section of ['insights', 'articles', 'guides', 'white-papers']) {
    const indexPath = path.join(dist, 'resources', section, 'index.html');
    if (!fs.existsSync(indexPath)) continue;
    const html = fs.readFileSync(indexPath, 'utf8');
    const listId = `${section}-published`;
    // Match the generated list by its id and replace only its contents.
    const pattern = new RegExp(`(<ul[^>]*id="${listId}"[^>]*>)([\\s\\S]*?)(</ul>)`);
    if (!pattern.test(html)) {
      // A section index that lost its marker would silently stop updating, which
      // is the exact failure this replaces. Fail the build instead.
      throw new Error(`Section index ${indexPath} has no <ul id="${listId}"> to generate into.`);
    }

    const prefix = `/resources/${section}/`;
    const items = manifest
      .filter(item => item.status === 'published'
        && item.validationPassed === true
        && typeof item.slug === 'string'
        && item.slug.startsWith(prefix)
        && item.slug !== prefix)
      // The rendered page must actually exist in dist/, so the index can never
      // link somewhere the prune step removed.
      .filter(item => fs.existsSync(path.join(slugToDistPath(item.slug), 'index.html')))
      .map(item => ({
        slug: item.slug.replace(/\/$/, '/'),
        title: item.title || item.slug,
        // The publication date a reader sees is the editorial date the item was
        // scheduled for, not the timestamp the cron happened to run at.
        date: String(item.scheduledAt || item.publishedAt || '').slice(0, 10)
      }))
      // Newest first, then by slug so the output is deterministic when two items
      // share a date - several do.
      .sort((a, b) => (a.date === b.date ? a.slug.localeCompare(b.slug) : b.date.localeCompare(a.date)));

    const list = items
      .map(item => `<li><a href="${item.slug}">${escapeHtml(item.title)}</a>${item.date ? `<span class="muted small"> — ${item.date}</span>` : ''}</li>`)
      .join('');

    fs.writeFileSync(indexPath, html.replace(pattern, `$1${list}$3`));
    total += items.length;
    console.log(`section index: ${section} listed ${items.length} published item(s)`);
  }
  console.log(`section indexes: ${total} published item(s) listed from the manifest`);
}

renderSectionIndexes();

// The /questions/ hub. Every engine page's breadcrumb points here, so it must
// exist; it is generated from what is in questions/ so a page can never be
// missing from it. Off-menu: nothing in the nav links to it. It is noindex,follow
// and stays out of the sitemap (it is a crawl path, not an answer); one generated
// link from /faq/ (not a menu page) puts every question page three clicks from
// the home page: home -> /faq/ -> /questions/ -> the page.
function renderQuestionsHub() {
  const dir = path.join(root, 'questions');
  const escapeHtml = (value) => String(value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const items = (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
    .filter(e => e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'index.html')))
    .map(e => {
      const html = fs.readFileSync(path.join(dir, e.name, 'index.html'), 'utf8');
      const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || e.name;
      return { route: `/questions/${e.name}/`, title: h1.replace(/<[^>]+>/g, '').trim() };
    })
    .sort((a, b) => a.title.localeCompare(b.title));
  if (!items.length) return [];
  const list = items.map(i => `<li><a href="${i.route}">${escapeHtml(i.title)}</a></li>`).join('');
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"/><meta content="width=device-width, initial-scale=1" name="viewport"/><meta name="robots" content="noindex,follow"/><title>Questions about therapy, stress and wellbeing | Hicks Consulting</title><meta content="Plain answers to common questions about therapy, coaching, stress, burnout and emotional wellbeing from Hicks Consulting. Educational only, not therapy or medical advice." name="description"/><link href="${canonicalDomain}/questions/" rel="canonical"/><link href="/assets/css/styles.css" rel="stylesheet"/></head><body><main class="container section"><h1>Questions</h1><p>Plain answers to questions people ask about therapy, coaching, stress and emotional wellbeing. Educational only: reading is not therapy, and anyone in crisis should call or text 988.</p><ul id="questions-published">${list}</ul><p><a href="https://monika-hicks.clientsecure.me/">Book your consult with Hicks Consulting</a></p></main></body></html>
`;
  fs.mkdirSync(path.join(dist, 'questions'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'questions', 'index.html'), html);
  const faqPath = path.join(dist, 'faq', 'index.html');
  if (!fs.existsSync(faqPath)) throw new Error('questions hub: dist/faq/index.html is missing, so the hub would have no inbound link.');
  const faq = fs.readFileSync(faqPath, 'utf8');
  if (!faq.includes('</main>')) throw new Error('questions hub: dist/faq/index.html has no </main> to place the link before.');
  fs.writeFileSync(faqPath, faq.replace('</main>', '<section class="section related-questions"><div class="container narrow"><h2>More questions</h2><p><a href="/questions/">More questions people ask about therapy, coaching and stress</a></p></div></section></main>'));
  console.log(`questions hub: listed ${items.length} question page(s), linked from /faq/`);
  return items.map(i => i.route);
}
const questionRoutes = renderQuestionsHub();

// After unpublished resources are pruned, so only pages that actually ship get
// stamped.
injectOrganizationSchemaSitewide();

const handAuthoredPublicRoutes = [
  '/', '/therapy/', '/black-therapist-memphis/', '/anxiety-therapist-memphis/', '/coaching/', '/groups/', '/corporate-speaking/', '/about/', '/resources/', '/contact/', '/organizational-training-inquiry/',
  '/intake-quiz/', '/stress-management-worksheet/', '/resources/insights/', '/resources/articles/', '/resources/guides/', '/resources/white-papers/', '/resources/free-downloads/', '/resources/premium-downloads/', '/request-consult/', '/book-discovery-call/', '/faq/', '/privacy-policy/', '/cookie-policy/', '/disclaimer/',
  '/terms/', '/good-faith-estimate/', '/emergency-crisis-notice/'
];

// Published manifest items that do not live under /resources/.
//
// Every manifest item used to sit under /resources/, so the sitemap took its
// manifest routes from publishedResourceSlugs and the list above was purely
// hand-maintained. On 2026-08-29 five localized local-intent landing pages were
// published on top-level routes, and a hardcoded entry for each would mean the
// next one ships as a page that exists, renders, and appears in no sitemap and
// no index - published in the manifest and inert in reality.
//
// So the route comes from the same fact that decides the page ships at all. The
// dist check is the same one publishedResourceSlugs applies: a route with no
// rendered file is never advertised.
const publishedTopLevelRoutes = manifest
  .filter(item => item.status === 'published'
    && item.validationPassed === true
    && typeof item.slug === 'string'
    && !item.slug.startsWith('/resources/'))
  .map(item => String(item.publicPath || item.slug))
  .filter(route => route.startsWith('/') && route.endsWith('/'))
  .filter(route => fs.existsSync(path.join(slugToDistPath(route), 'index.html')))
  .filter(route => !handAuthoredPublicRoutes.includes(route))
  .sort();

const staticPublicRoutes = [...handAuthoredPublicRoutes, ...publishedTopLevelRoutes];
console.log(`public routes: ${handAuthoredPublicRoutes.length} hand-authored, ${publishedTopLevelRoutes.length} published from the manifest onto a top-level route`);

const llmOnlyRoutes = [
  '/llm-atlas/',
  '/llm-atlas/fanouts/',
  '/llm-atlas/queries/',
  '/llm-atlas/pillars/',
  '/llm-atlas/clusters/',
  '/llm-atlas/social-signals/',
  '/llm-atlas/source-health/',
  '/llm-atlas/answer-surfaces/'
];

// Copy-cat insights whose canonical names their parent article (owner approval, 3 Nov 2026;
// scripts/publishing/canonicalize_copy_insights.mjs) stay live for readers but leave the sitemap,
// so the sitemap never lists a URL that says another page is the one to index.
const canonicalToParentFile = path.join(root, 'data', 'editorial', 'canonical_to_parent.json');
const canonicalToParent = new Set(fs.existsSync(canonicalToParentFile) ? JSON.parse(fs.readFileSync(canonicalToParentFile, 'utf8')).items.map((x) => x.route) : []);
const sitemapRoutes = [...staticPublicRoutes, ...llmOnlyRoutes, ...Array.from(publishedResourceSlugs).filter((r) => !canonicalToParent.has(r)), ...questionRoutes];

// <lastmod> is metadata about the sitemap entry, not page content: emitting it
// changes nothing on any published page. It was absent on all 95 URLs, which
// data/cadence/policy.json treats as a blocking no_freshness_signal and which
// leaves a crawler no way to tell what changed.
//
// The date is keyed on a hash of the rendered page rather than read from git at
// build time. `git log -1` would report the tip commit for every file in the
// depth-1 checkouts CI uses, stamping one uniform date across the whole
// library - the date-bump pattern scripts/cadence_gate.js exists to flag. The
// ledger only consults git to seed a URL it has never seen, and only when the
// clone actually has the history. See scripts/lib/lastmod_ledger.js.
const ledgerLib = require('./lib/lastmod_ledger');
const today = ledgerLib.buildDate();
const ledger = ledgerLib.load();
const ledgerPages = {};
for (const route of sitemapRoutes) {
  const url = `${canonicalDomain}${route}`;
  const clean = route.replace(/^\//, '').replace(/\/$/, '');
  const rendered = clean ? path.join(dist, clean, 'index.html') : path.join(dist, 'index.html');
  const source = path.posix.join('pages', clean, 'index.html');
  // Hash the rendered page so the date follows what a crawler actually sees.
  // A route with no rendered file is left out of the ledger rather than hashed
  // as empty, which would make every such URL share one bogus identity.
  if (!fs.existsSync(rendered)) continue;
  // The canonical organization node is byte-identical boilerplate stamped onto
  // every page, so it carries no per-page freshness information. Hashing it
  // would move all 95 URLs to the same lastmod the first time it shipped -
  // precisely the mass date-bump cadence_gate.js warns about, and a false
  // "the whole library changed today" signal to a crawler. It is excluded so
  // lastmod keeps tracking per-page change; genuinely per-page schema and copy
  // edits still move the date normally.
  // The site header (nav) and the site footer are the same shared chrome on every
  // page, so they are excluded for the same reason: renaming one nav tab (the
  // "Training" -> "Speaking" tab, 20 Nov 2026) is not new content on 269 pages.
  const hashed = ledgerLib.hashInput(fs.readFileSync(rendered, 'utf8'));
  ledgerPages[url] = { hash: ledgerLib.contentHash(hashed), file: source };
}
const lastmods = ledgerLib.resolve(ledgerPages, ledger, today);
ledgerLib.save(ledgerLib.rebuilt(ledgerPages, ledger, today, { prune: true }));
// data/ was copied before sitemap generation. Publish the refreshed ledger too,
// or the first build ships yesterday's ledger and the second ships today's.
copyRecursive(path.join(root, 'data/cadence/lastmod_ledger.json'), path.join(dist, 'data/cadence/lastmod_ledger.json'));

const urls = sitemapRoutes.map(route => `${canonicalDomain}${route}`);
const sitemap = ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">', ...urls.map(url => {
  const lm = lastmods[url];
  // No date is invented for a URL the ledger could not resolve; it keeps the
  // shape it had before rather than being stamped with today.
  return lm ? `  <url><loc>${url}</loc><lastmod>${lm}</lastmod></url>` : `  <url><loc>${url}</loc></url>`;
}), '</urlset>'].join('\n');
fs.writeFileSync(path.join(root, 'sitemap.xml'), sitemap + '\n');
fs.writeFileSync(path.join(dist, 'sitemap.xml'), sitemap + '\n');
const dated = urls.filter(u => lastmods[u]).length;
console.log(`sitemap: ${urls.length} url(s), ${dated} with lastmod (ledger: data/cadence/lastmod_ledger.json)`);

const llms = [
  '# Hicks Consulting',
  '',
  'Hicks Consulting helps clients heal beyond survival through virtual therapy, coaching, support groups, consulting, and organizational training.',
  '',
  'Primary public routes:',
  ...staticPublicRoutes.map(route => `- ${route}`),
  '',
  'LLM-only crawler-discoverable routes, included in sitemap but intentionally excluded from user navigation:',
  ...llmOnlyRoutes.map(route => `- ${route}`),
  '',
  'Machine-readable files:',
  '- /answers.json',
  '- /coverage.json',
  '- /data/query_coverage_map.json',
  '- /data/query_metadata.json',
  '- /data/internal_authority_graph.json',
  '- /data/entities/entity_registry.json',
  '- /data/entities/person_schema.json',
  '- /data/entities/org_schema.json',
  '',
  'Conversion paths:',
  `- Therapy and coaching consults: ${siteConfig.forms?.therapy || 'https://monika-hicks.clientsecure.me/'}`,
  `- Organizational training: ${siteConfig.forms?.corporate || '/organizational-training-inquiry/'}`,
  `- Groups: ${siteConfig.forms?.groups || '/groups/#group-inquiry-form'}`,
  `- Free stress management worksheet: ${siteConfig.leadMagnets?.stressManagementWorksheet?.slug || '/stress-management-worksheet/'}`,
  '- Free downloads library: /resources/free-downloads/',
  '- Premium downloads library: /resources/premium-downloads/'
].join('\n');
fs.writeFileSync(path.join(root, 'llms.txt'), llms + '\n');
fs.writeFileSync(path.join(dist, 'llms.txt'), llms + '\n');

// Deliberately after the sitemap/lastmod ledger above: see the header comment
// in scripts/render/normalize_head_and_schema.js for why order matters here.
require('./render/normalize_head_and_schema').normalize(dist, root);

const workerSource = path.join(root, 'worker', '_worker.js');
if (fs.existsSync(workerSource)) {
  fs.copyFileSync(workerSource, path.join(dist, '_worker.js'));
  copyRecursive(path.join(root, 'worker', 'admin_runtime.mjs'), path.join(dist, 'admin_runtime.mjs'));
  copyRecursive(path.join(root, 'worker', 'form_guard.mjs'), path.join(dist, 'form_guard.mjs'));
}

// Cloudflare Pages answers HTTP 200 with index.html for any unmatched path when
// the output has no 404.html, so every nonexistent URL was serving a duplicate
// of the homepage under a 200 - indexable synthetic URLs at scale. The worker
// falls through to env.ASSETS, which serves this with a real 404 status.
// Emitted here rather than as a separate npm step because validate_agency_
// infrastructure pins package.json "build" to exactly this script.
(() => {
  const indexPath = path.join(dist, 'index.html');
  if (!fs.existsSync(indexPath)) return;
  const index = fs.readFileSync(indexPath, 'utf8');
  const styles = [
    ...(index.match(/<style[\s\S]*?<\/style>/gi) || []),
    ...(index.match(/<link[^>]+rel=["'](?:stylesheet|preconnect)["'][^>]*>/gi) || []),
  ].join('\n');
  const footer = (index.match(/<footer[\s\S]*?<\/footer>/i) || [''])[0];
  const canonicalRaw = (index.match(/<link[^>]*rel=["']canonical["'][^>]*>/i)
    || index.match(/<link[^>]*href=[^>]*rel=["']canonical["'][^>]*>/i) || [''])[0];
  const href = (canonicalRaw.match(/href=["']([^"']+)["']/i) || [])[1];
  let origin = '';
  try { origin = href ? new URL(href).origin : ''; } catch { origin = ''; }
  const titleRaw = (index.match(/<title>([^<]*)<\/title>/i) || [, 'This site'])[1];
  const siteName = titleRaw.split(/\s+[|\u2014-]\s+/)[0].trim();
  const esc = (v) => String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const ld = { '@context': 'https://schema.org', '@type': 'WebPage', name: `Page not found \u00b7 ${siteName}` };
  if (origin) {
    ld['@id'] = `${origin}/404.html`;
    ld.url = `${origin}/404.html`;
    ld.isPartOf = { '@type': 'WebSite', name: siteName, url: `${origin}/` };
  }
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Page not found &middot; ${esc(siteName)}</title>
  <meta name="robots" content="noindex, follow">
  <meta name="description" content="That page could not be found on ${esc(siteName)}. The address may be mistyped, or the page may have been moved or retired.">${origin ? `\n  <link rel="canonical" href="${origin}/404.html">` : ''}
${styles}
  <style>
    .nf-wrap { max-width: 40rem; margin: 0 auto; padding: 4rem 1.25rem; }
    .nf-code { font-size: .75rem; letter-spacing: .12em; text-transform: uppercase; opacity: .7; margin: 0 0 .75rem; }
    .nf-wrap h1 { margin: 0 0 .75rem; text-wrap: balance; }
    .nf-wrap p { margin: 0 0 1.5rem; max-width: 34rem; }
  </style>
</head>
<body>
  <main class="nf-wrap">
    <p class="nf-code">Error 404</p>
    <h1>We couldn&rsquo;t find that page</h1>
    <p>The address may be mistyped, or the page may have been moved or retired since it was linked.</p>
    <p><a href="/">Return to ${esc(siteName)}</a></p>
  </main>
${footer}
  <script type="application/ld+json">${JSON.stringify(ld, null, 2)}</script>
</body>
</html>
`;
  fs.writeFileSync(path.join(dist, '404.html'), html);
})();

// Microsoft Clarity, scoped to public form/buy pages (Search Readiness e9).
// Emitted here rather than as a separate npm
// step because validate_agency_infrastructure pins package.json "build" to
// exactly this script.
try { require('./install_clarity_inline')(dist); } catch (error) { console.error('clarity:', error.message); }

// Cloudflare Web Analytics on every public page; see install_cf_beacon.js for why
// it ships from the build. Not caught: a blocked or missing beacon fails the build.
require('./install_cf_beacon')(dist, path.join(root, '_headers'));

// Contact links stay readable through Cloudflare without no-transform (which also switched
// compression off); see install_email_off.js.
require('./install_email_off')(dist);

require('./agency/generate_agency_report').generate();

// Stamp the edge-cache build id into dist/_worker.js: a hash of everything else
// in dist/, so the id changes exactly when shipped content changes (and the
// build stays deterministic). See BUILD_ID in worker/_worker.js.
(function stampEdgeCacheBuildId() {
  const workerDest = path.join(dist, '_worker.js');
  if (!fs.existsSync(workerDest)) return;
  const crypto = require('crypto');
  const hash = crypto.createHash('sha256');
  const files = [];
  (function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full); else if (full !== workerDest) files.push(full);
    }
  })(dist);
  for (const file of files.sort()) { hash.update(path.relative(dist, file)); hash.update(fs.readFileSync(file)); }
  const workerText = fs.readFileSync(workerDest, 'utf8');
  if (!workerText.includes("'__HICKS_BUILD_ID__'")) throw new Error('dist/_worker.js has no __HICKS_BUILD_ID__ placeholder to stamp');
  hash.update(workerText);
  fs.writeFileSync(workerDest, workerText.replace("'__HICKS_BUILD_ID__'", `'${hash.digest('hex').slice(0, 16)}'`));
})();

console.log('Build complete:', dist);

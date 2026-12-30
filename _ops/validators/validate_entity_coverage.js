// validate:entities (restored 10 Nov 2026, hostile review: identity claims only).
//  - the canonical Person is "Monika Hicks, LCSW" (her licensed credential, as she states it);
//  - sameAs carries only verified profiles: the Person's verified LinkedIn, the Organization's
//    verified Instagram and Facebook, never Monika's profiles or editorial evidence on the
//    Organization, and never the noncanonical Mississippi Psychology Today duplicate.
const { read, fail, path } = require('./util');
const { isDeepStrictEqual } = require('node:util');
function parse(file){ try { return JSON.parse(read(file)); } catch(error){ fail(`${file} is not valid JSON: ${error.message}`); } }
const person = parse('data/entities/person_schema.json');
const orgSchema = parse('data/entities/org_schema.json');
const VERIFIED_PERSON_SAMEAS = new Set(['https://www.linkedin.com/in/monika-hicks-lcsw-8168b6b0/']);
const VERIFIED_ORG_SAMEAS = new Set(['https://www.instagram.com/hicksconsulting', 'https://www.facebook.com/profile.php?id=61563824221571']);
const MS_DUPLICATE = /psychologytoday\.com\/us\/therapists\/monika-hicks-olive-branch-ms\/1663504/;
if(person['@type'] !== 'Person') fail('Monika person schema must be a schema.org Person.');
if(person.name !== 'Monika Hicks, LCSW') fail(`Monika canonical Person name is "${person.name}", not "Monika Hicks, LCSW".`);
const personSameAs = person.sameAs || [];
if(!personSameAs.length) fail('Monika Person sameAs is empty; the verified LinkedIn profile belongs there.');
for(const url of personSameAs) if(!VERIFIED_PERSON_SAMEAS.has(url)) fail(`Monika Person sameAs carries an unverified profile: ${url}`);
const orgSameAs = orgSchema.sameAs || [];
if(!orgSameAs.length) fail('Hicks Consulting Organization sameAs is empty; the verified social profiles belong there.');
for(const url of orgSameAs) if(!VERIFIED_ORG_SAMEAS.has(url)) fail(`Hicks Consulting Organization sameAs carries an unverified or person/editorial profile: ${url}`);
for(const item of [...(person.subjectOf || []), ...personSameAs.map(url => ({ url }))]) if(item && MS_DUPLICATE.test(item.url || '')) fail('Noncanonical Mississippi Psychology Today profile must not be promoted into the Person.');
// The canonical entity source must be valid on both core pages and posts.
if ('openingHoursSpecification' in orgSchema) fail('Organization opening hours belong on ContactPoint.hoursAvailable.');
const cp = orgSchema.contactPoint;
if (cp?.['@type'] !== 'ContactPoint' || cp.email !== orgSchema.email ||
    !Array.isArray(cp.hoursAvailable) || cp.hoursAvailable.length === 0 ||
    cp.hoursAvailable.some(h => h['@type'] !== 'OpeningHoursSpecification' || !h.dayOfWeek || !h.opens || !h.closes)) {
  fail('Organization ContactPoint must carry the existing email and typed appointment hours.');
}
for (const entity of [orgSchema, person]) {
  const profiles = (entity.subjectOf || []).filter(profile => profile['@type'] === 'ProfilePage');
  if (!profiles.length) fail(`No ProfilePage references found for ${entity.name}.`);
  for (const profile of profiles) {
    const main = profile.mainEntity;
    if (main?.['@type'] !== entity['@type'] || main?.['@id'] !== entity['@id'] || main?.name !== entity.name) {
      fail(`ProfilePage mainEntity must identify ${entity.name} by type, ID and name: ${profile.url}`);
    }
  }
}
// A source-only validation would miss an old split renderer still emitting
// the pre-fix Organization on core pages. Assert the exact canonical block
// on every built sitemap URL, including the home page and question pages.
const sitemap = read('dist/sitemap.xml');
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
if (!urls.length) fail('Built sitemap has no URLs to validate for canonical entity coverage.');
function requireRenderedEntity(file, id, expected) {
  const html = read(file);
  const blocks = [...html.matchAll(new RegExp(`<script id="${id}" type="application/ld\\+json">([\\s\\S]*?)<\\/script>`, 'g'))];
  if (blocks.length !== 1) fail(`${file}: expected exactly one ${id} block; got ${blocks.length}.`);
  let node;
  try { node = JSON.parse(blocks[0][1]); } catch (error) { fail(`${file}: invalid ${id} JSON: ${error.message}`); }
  if (!isDeepStrictEqual(node, expected)) fail(`${file}: rendered ${id} differs from canonical source.`);
}
for (const url of urls) {
  const route = new URL(url).pathname.replace(/^\/+|\/+$/g, '');
  requireRenderedEntity(path.join('dist', route, 'index.html'), 'hicks-organization-schema', orgSchema);
}
requireRenderedEntity('dist/about/index.html', 'monika-person-schema', person);
console.log(`Canonical schema verified on ${urls.length} sitemap URLs and the About Person block.`);
console.log(`Entity coverage OK (Person "${person.name}"; ${personSameAs.length} + ${orgSameAs.length} sameAs, all verified)`);

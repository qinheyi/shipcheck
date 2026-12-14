const test = require('node:test'); const assert = require('node:assert');
const { scoreVersion, releaseNotes, releaseNotesStorage, pickDefaultVersion, hasAcceptanceCriteria } = require('../src/engine/score');
const now = Date.parse('2026-11-01T00:00:00Z');
const issues = [
  { key: 'SHOP-1', summary: 'Checkout crash', type: 'Bug', priority: 'Highest', statusCategory: 'indeterminate', assignee: 'A', updated: '2026-10-31' },
  { key: 'SHOP-2', summary: 'Gift cards', type: 'Story', priority: 'Medium', statusCategory: 'new', updated: '2026-10-01', description: 'make gift cards' },
  { key: 'SHOP-3', summary: 'Faster search', type: 'Story', statusCategory: 'done', epic: 'Search', updated: '2026-10-30' },
  { key: 'SHOP-4', summary: 'Apple Pay', type: 'Story', statusCategory: 'indeterminate', assignee: 'B', updated: '2026-10-31', description: 'Acceptance criteria: works', blockedBy: [{ key: 'SHOP-1', done: false }, { key: 'SHOP-3', done: true }] },
  { key: 'SHOP-5', summary: 'Wrong VAT', type: 'Bug', statusCategory: 'done', epic: 'Checkout', updated: '2026-10-30' },
];
test('blocker forces NO-GO', () => { const r = scoreVersion(issues, {}, now); assert.equal(r.verdict, 'NO-GO'); assert.equal(r.risks[0].rule, 'open-blocker'); });
test('clean version is GO', () => { const r = scoreVersion([issues[2]], {}, now); assert.equal(r.verdict, 'GO'); assert.equal(r.score, 100); });
test('empty version is NO-GO with guidance', () => { const r = scoreVersion([], {}, now); assert.equal(r.verdict, 'NO-GO'); assert.match(r.recommendations[0], /No issues/); });
test('blocked-by only counts unfinished links', () => { const r = scoreVersion(issues, {}, now); const b = r.risks.find(x => x.rule === 'blocked-by-open'); assert.equal(b.key, 'SHOP-4'); assert.match(b.detail, /SHOP-1/); assert.doesNotMatch(b.detail, /SHOP-3/); });
test('stale + missing AC + unassigned on SHOP-2', () => { const r = scoreVersion(issues, {}, now); const rules = r.risks.filter(x => x.key === 'SHOP-2').map(x => x.rule).sort(); assert.deepEqual(rules, ['missing-ac', 'stale', 'unassigned']); });
test('custom thresholds change the verdict', () => { const only = [issues[1]]; assert.equal(scoreVersion(only, {}, now).verdict, 'GO'); assert.equal(scoreVersion(only, { goThreshold: 95 }, now).verdict, 'NO-GO'); });
test('progress and days to release', () => { const r = scoreVersion(issues, {}, now, { releaseDate: '2026-11-03' }); assert.equal(r.progress, 40); assert.equal(r.daysToRelease, 2); });
test('ADF task list counts as acceptance criteria', () => { assert.ok(hasAcceptanceCriteria({ description: '{"type":"taskItem"}' })); });
test('notes grouped by epic', () => { assert.match(releaseNotes('2.3', issues), /## Search\n- Faster search \(SHOP-3\)/); assert.match(releaseNotes('2.3', issues), /Fixed: Wrong VAT/); });
test('storage notes escape html and link keys', () => { const h = releaseNotesStorage('2.3', [{ ...issues[2], summary: 'a<b' }], 'https://x.atlassian.net'); assert.match(h, /a&lt;b/); assert.match(h, /browse\/SHOP-3/); });
test('default version is earliest unreleased', () => { const v = pickDefaultVersion([{ name: '1.0', released: true }, { name: '2.4.0', releaseDate: '2026-12-30' }, { name: '2.3.0', releaseDate: '2026-12-18' }]); assert.equal(v.name, '2.3.0'); });

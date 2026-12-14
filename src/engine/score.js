// Pure release-readiness rules. No Forge imports so it can be unit-tested locally
// and reused by the Jira page, the Rovo actions and the CLI demo harness.
const DEFAULTS = {
  staleDays: 7,
  blockerPriorities: ['Blocker', 'Highest'],
  highPriorities: ['High'],
  blockerWeight: 25,
  blockedByWeight: 15,
  highBugWeight: 10,
  missingAcWeight: 5,
  unassignedWeight: 5,
  staleWeight: 3,
  goThreshold: 80,
};

const RULE_LABELS = {
  'open-blocker': 'Open blocker',
  'blocked-by-open': 'Blocked by unfinished work',
  'open-high-bug': 'High-priority bug open',
  'missing-ac': 'Story without acceptance criteria',
  unassigned: 'Nobody owns it',
  stale: 'Stale (no recent update)',
};

const DAY = 86400000;
function daysBetween(a, b) { return Math.floor((b - a) / DAY); }

function hasAcceptanceCriteria(issue) {
  const text = `${issue.description || ''}`.toLowerCase();
  return /acceptance criteria|given\b.*\bwhen\b.*\bthen\b|- \[ \]|"taskitem"/.test(text);
}

function isBlocker(i, o) {
  if ((i.labels || []).map(l => l.toLowerCase()).includes('blocker')) return true;
  return i.type === 'Bug' && o.blockerPriorities.includes(i.priority);
}

function scoreVersion(issues, opts = {}, now = Date.now(), version = null) {
  const o = { ...DEFAULTS, ...opts };
  const risks = [];
  for (const i of issues) {
    if (i.statusCategory === 'done') continue;
    if (isBlocker(i, o))
      risks.push({ key: i.key, rule: 'open-blocker', weight: o.blockerWeight, detail: `Blocker still open: ${i.summary}` });
    else if (i.type === 'Bug' && o.highPriorities.includes(i.priority))
      risks.push({ key: i.key, rule: 'open-high-bug', weight: o.highBugWeight, detail: `${i.priority} bug open: ${i.summary}` });
    const openBlockers = (i.blockedBy || []).filter(b => !b.done);
    if (openBlockers.length)
      risks.push({ key: i.key, rule: 'blocked-by-open', weight: o.blockedByWeight, detail: `Blocked by ${openBlockers.map(b => b.key).join(', ')} (not done)` });
    if (i.type === 'Story' && !hasAcceptanceCriteria(i))
      risks.push({ key: i.key, rule: 'missing-ac', weight: o.missingAcWeight, detail: `Story has no acceptance criteria: ${i.summary}` });
    if (!i.assignee)
      risks.push({ key: i.key, rule: 'unassigned', weight: o.unassignedWeight, detail: `Open ${i.type || 'issue'} has no assignee` });
    if (i.updated) {
      const idle = daysBetween(new Date(i.updated).getTime(), now);
      if (idle > o.staleDays)
        risks.push({ key: i.key, rule: 'stale', weight: o.staleWeight, detail: `No update for ${idle} days` });
    }
  }
  const score = Math.max(0, 100 - risks.reduce((s, r) => s + r.weight, 0));
  const hasBlocker = risks.some(r => r.rule === 'open-blocker');
  const verdict = issues.length > 0 && !hasBlocker && score >= o.goThreshold ? 'GO' : 'NO-GO';
  risks.sort((a, b) => b.weight - a.weight || a.key.localeCompare(b.key));
  const byRule = {};
  for (const r of risks) byRule[r.rule] = (byRule[r.rule] || 0) + 1;
  const done = issues.filter(i => i.statusCategory === 'done').length;
  let daysToRelease = null;
  if (version && version.releaseDate) daysToRelease = daysBetween(now, new Date(`${version.releaseDate}T23:59:59Z`).getTime());
  return {
    score, verdict, total: issues.length, open: issues.length - done, done,
    progress: issues.length ? Math.round((done / issues.length) * 100) : 0,
    daysToRelease, releaseDate: version?.releaseDate || null,
    byRule, risks, recommendations: recommend(risks, verdict, issues.length, daysToRelease, o),
  };
}

function recommend(risks, verdict, total, daysToRelease, o) {
  if (!total) return ['No issues are assigned to this fix version yet. Add issues before running a release check.'];
  const recs = [];
  const keys = rule => [...new Set(risks.filter(r => r.rule === rule).map(r => r.key))];
  if (keys('open-blocker').length) recs.push(`Resolve or explicitly descope blockers first: ${keys('open-blocker').join(', ')}.`);
  if (keys('blocked-by-open').length) { const k = keys('blocked-by-open'); recs.push(`Unblock dependency chains: ${k.join(', ')} ${k.length > 1 ? 'are' : 'is'} waiting on unfinished work.`); }
  if (keys('open-high-bug').length) recs.push(`Triage high-priority bugs (fix, or move to the next version): ${keys('open-high-bug').join(', ')}.`);
  if (keys('unassigned').length) recs.push(`Assign an owner to ${keys('unassigned').join(', ')}.`);
  if (keys('missing-ac').length) recs.push(`Add acceptance criteria so QA can sign off: ${keys('missing-ac').join(', ')}.`);
  if (keys('stale').length) recs.push(`Check in on stale work (idle > ${o.staleDays} days): ${keys('stale').join(', ')}.`);
  if (daysToRelease !== null && daysToRelease < 0) recs.push(`The planned release date passed ${-daysToRelease} day(s) ago; update the date or ship.`);
  else if (daysToRelease !== null && verdict === 'NO-GO' && daysToRelease <= 3) recs.push(`Only ${daysToRelease} day(s) to the planned release date: consider cutting scope.`);
  if (verdict === 'GO') recs.push('Release looks healthy. Draft the release notes and ship.');
  return recs;
}

function groupDone(issues) {
  const groups = {};
  for (const i of issues.filter(x => x.statusCategory === 'done')) {
    const g = i.epic || 'Other improvements';
    (groups[g] ||= []).push(i);
  }
  return groups;
}

function noteLine(i) { return `${i.type === 'Bug' ? 'Fixed: ' : ''}${i.summary} (${i.key})`; }

function releaseNotes(versionName, issues) {
  const lines = [`# Release ${versionName}`, ''];
  for (const [epic, list] of Object.entries(groupDone(issues))) {
    lines.push(`## ${epic}`);
    for (const i of list) lines.push(`- ${noteLine(i)}`);
    lines.push('');
  }
  const open = issues.filter(x => x.statusCategory !== 'done');
  if (open.length) lines.push(`_${open.length} issue(s) in this version are not done and are excluded._`);
  return lines.join('\n');
}

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function releaseNotesStorage(versionName, issues, siteUrl = '') {
  const parts = [`<p>Draft generated by ShipCheck from Jira fix version <strong>${esc(versionName)}</strong>. Review before publishing.</p>`];
  for (const [epic, list] of Object.entries(groupDone(issues))) {
    parts.push(`<h2>${esc(epic)}</h2><ul>`);
    for (const i of list) {
      const key = siteUrl ? `<a href="${esc(siteUrl)}/browse/${esc(i.key)}">${esc(i.key)}</a>` : esc(i.key);
      parts.push(`<li>${i.type === 'Bug' ? 'Fixed: ' : ''}${esc(i.summary)} (${key})</li>`);
    }
    parts.push('</ul>');
  }
  const open = issues.filter(x => x.statusCategory !== 'done');
  if (open.length) parts.push(`<p><em>${open.length} issue(s) in this version are not done and are excluded.</em></p>`);
  return parts.join('');
}

function pickDefaultVersion(versions) {
  const unreleased = versions.filter(v => !v.released && !v.archived);
  unreleased.sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999'));
  return unreleased[0] || versions[versions.length - 1] || null;
}

module.exports = { scoreVersion, releaseNotes, releaseNotesStorage, pickDefaultVersion, hasAcceptanceCriteria, DEFAULTS, RULE_LABELS };

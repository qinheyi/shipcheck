import api, { route } from '@forge/api';
import Resolver from '@forge/resolver';
import { kvs } from '@forge/kvs';
const { scoreVersion, releaseNotes, releaseNotesStorage, pickDefaultVersion, DEFAULTS, RULE_LABELS } = require('./engine/score');
const { FIELDS, buildJql, mapIssue } = require('./engine/jira');

const CONFIG_KEYS = ['staleDays', 'goThreshold', 'blockerWeight', 'blockedByWeight', 'highBugWeight', 'missingAcWeight', 'unassignedWeight', 'staleWeight'];

async function jiraJson(r) {
  const res = await api.asUser().requestJira(r, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Jira API ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

async function getVersions(projectKey) {
  const list = await jiraJson(route`/rest/api/3/project/${projectKey}/versions`);
  return list.map(v => ({ id: v.id, name: v.name, released: !!v.released, archived: !!v.archived, releaseDate: v.releaseDate || null }));
}

async function fetchVersionIssues(projectKey, versionName) {
  const jql = buildJql(projectKey, versionName);
  const out = [];
  let token;
  do {
    const page = token
      ? await jiraJson(route`/rest/api/3/search/jql?jql=${jql}&fields=${FIELDS}&maxResults=100&nextPageToken=${token}`)
      : await jiraJson(route`/rest/api/3/search/jql?jql=${jql}&fields=${FIELDS}&maxResults=100`);
    out.push(...(page.issues || []).map(mapIssue));
    token = page.nextPageToken;
  } while (token && out.length < 1000);
  return out;
}

async function getConfig(projectKey) {
  const saved = (projectKey && (await kvs.get(`config:${projectKey}`))) || {};
  return { ...pick(DEFAULTS, CONFIG_KEYS), ...saved };
}

function pick(o, keys) { const r = {}; for (const k of keys) if (o[k] !== undefined) r[k] = o[k]; return r; }

async function siteUrl() {
  try { return (await jiraJson(route`/rest/api/3/serverInfo`)).baseUrl; } catch { return ''; }
}

async function resolveTarget(projectKey, versionName) {
  if (!projectKey) throw new Error('A Jira project key is required (e.g. SHOP).');
  const versions = await getVersions(projectKey);
  const version = versionName
    ? versions.find(v => v.name.toLowerCase() === String(versionName).toLowerCase().replace(/^v(?=\d)/, '')) || versions.find(v => v.name.toLowerCase() === String(versionName).toLowerCase())
    : pickDefaultVersion(versions);
  if (!version) throw new Error(`Fix version "${versionName || '(next unreleased)'}" not found in ${projectKey}. Available: ${versions.map(v => v.name).join(', ') || 'none'}`);
  return { projectKey, version };
}

async function runCheck(projectKey, versionName) {
  const t = await resolveTarget(projectKey, versionName);
  const [issues, config] = await Promise.all([fetchVersionIssues(t.projectKey, t.version.name), getConfig(t.projectKey)]);
  const result = scoreVersion(issues, config, Date.now(), t.version);
  return { projectKey: t.projectKey, versionName: t.version.name, ...result, ruleLabels: RULE_LABELS };
}

async function createDraft(projectKey, versionName, spaceKey) {
  const t = await resolveTarget(projectKey, versionName);
  const issues = await fetchVersionIssues(t.projectKey, t.version.name);
  const spaceRes = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?keys=${spaceKey}`, { headers: { Accept: 'application/json' } });
  if (!spaceRes.ok) throw new Error(`Confluence API ${spaceRes.status}. Is ShipCheck installed in Confluence on this site?`);
  const space = (await spaceRes.json()).results?.[0];
  if (!space) throw new Error(`Confluence space "${spaceKey}" not found or not visible to you.`);
  const value = releaseNotesStorage(t.version.name, issues, await siteUrl());
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ spaceId: space.id, status: 'draft', title: `Release notes ${t.projectKey} ${t.version.name} (${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC)`, body: { representation: 'storage', value } }),
  });
  const page = await res.json();
  if (!res.ok) throw new Error(`Could not create page: ${JSON.stringify(page).slice(0, 200)}`);
  const base = page._links?.base || '';
  return { pageId: page.id, title: page.title, status: 'draft', spaceKey, url: page._links?.editui ? `${base}${page._links.editui}` : `${base}${page._links?.webui || ''}` };
}

// ---- Rovo actions (inputs arrive as top-level payload properties) ----
export async function checkRelease(payload) {
  const projectKey = payload.projectKey || payload.context?.jira?.projectKey;
  try { return await runCheck(projectKey, payload.versionName); }
  catch (e) { return { error: e.message }; }
}

export async function draftNotes(payload) {
  const projectKey = payload.projectKey || payload.context?.jira?.projectKey;
  try { return await createDraft(projectKey, payload.versionName, payload.spaceKey); }
  catch (e) { return { error: e.message }; }
}

// ---- Jira project page resolver ----
const resolver = new Resolver();
resolver.define('versions', async ({ payload }) => {
  const versions = await getVersions(payload.projectKey);
  return { versions, defaultVersion: pickDefaultVersion(versions)?.name || null };
});
resolver.define('check', ({ payload }) => runCheck(payload.projectKey, payload.versionName));
resolver.define('previewNotes', async ({ payload }) => {
  const issues = await fetchVersionIssues(payload.projectKey, payload.versionName);
  return { markdown: releaseNotes(payload.versionName, issues) };
});
resolver.define('spaces', async () => {
  const res = await api.asUser().requestConfluence(route`/wiki/api/v2/spaces?limit=50&status=current`, { headers: { Accept: 'application/json' } });
  if (!res.ok) return { spaces: [], error: `Confluence not reachable (${res.status}). Install ShipCheck in Confluence to create drafts.` };
  return { spaces: ((await res.json()).results || []).map(s => ({ key: s.key, name: s.name })) };
});
resolver.define('createDraft', ({ payload }) => createDraft(payload.projectKey, payload.versionName, payload.spaceKey));
resolver.define('getConfig', ({ payload }) => getConfig(payload.projectKey));
resolver.define('saveConfig', async ({ payload }) => {
  const clean = {};
  for (const k of CONFIG_KEYS) {
    const n = Number(payload.config?.[k]);
    if (Number.isFinite(n) && n >= 0 && n <= 1000) clean[k] = n;
  }
  await kvs.set(`config:${payload.projectKey}`, clean);
  return getConfig(payload.projectKey);
});
export const handler = resolver.getDefinitions();

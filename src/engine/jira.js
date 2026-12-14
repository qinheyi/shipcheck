// Maps Jira REST v3 issues into the shape the scoring engine expects. Pure, testable.
const FIELDS = 'summary,status,issuetype,priority,assignee,updated,labels,parent,description,issuelinks';

function buildJql(projectKey, versionName) {
  const q = s => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  return `project = ${q(projectKey)} AND fixVersion = ${q(versionName)} ORDER BY key ASC`;
}

function mapIssue(x) {
  const f = x.fields || {};
  const blockedBy = (f.issuelinks || [])
    .filter(l => l.type?.inward === 'is blocked by' && l.inwardIssue)
    .map(l => ({ key: l.inwardIssue.key, done: l.inwardIssue.fields?.status?.statusCategory?.key === 'done' }));
  return {
    key: x.key,
    summary: f.summary,
    statusCategory: f.status?.statusCategory?.key,
    status: f.status?.name,
    type: f.issuetype?.name,
    priority: f.priority?.name,
    assignee: f.assignee?.displayName || null,
    updated: f.updated,
    labels: f.labels || [],
    epic: f.parent?.fields?.issuetype?.name === 'Epic' ? f.parent.fields.summary : (f.parent?.fields?.summary || null),
    description: JSON.stringify(f.description || ''),
    blockedBy,
  };
}

module.exports = { FIELDS, buildJql, mapIssue };

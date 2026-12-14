import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box, Button, DynamicTable, Heading, Inline, Label, Link, List, ListItem, LoadingButton, Lozenge, ProgressBar,
  SectionMessage, Select, Spinner, Stack, Tab, TabList, TabPanel, Tabs, Text, Textfield, useProductContext, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const RULE_APPEARANCE = { 'open-blocker': 'removed', 'blocked-by-open': 'removed', 'open-high-bug': 'moved', 'missing-ac': 'new', unassigned: 'default', stale: 'default' };
const CONFIG_FIELDS = [
  ['goThreshold', 'GO threshold (score needed to ship)'], ['staleDays', 'Stale after N days'],
  ['blockerWeight', 'Penalty: open blocker'], ['blockedByWeight', 'Penalty: blocked by unfinished work'],
  ['highBugWeight', 'Penalty: high-priority bug'], ['missingAcWeight', 'Penalty: story without acceptance criteria'],
  ['unassignedWeight', 'Penalty: unassigned'], ['staleWeight', 'Penalty: stale issue'],
];

const App = () => {
  const context = useProductContext();
  const projectKey = context?.extension?.project?.key;
  const [versions, setVersions] = useState(null);
  const [version, setVersion] = useState(null);
  const [result, setResult] = useState(null);
  const [notes, setNotes] = useState(null);
  const [spaces, setSpaces] = useState([]);
  const [space, setSpace] = useState(null);
  const [draft, setDraft] = useState(null);
  const [config, setConfig] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const guard = (name, fn) => async () => {
    setBusy(name); setError('');
    try { await fn(); } catch (e) { setError(e.message || String(e)); } finally { setBusy(''); }
  };

  useEffect(() => {
    if (!projectKey) return;
    invoke('versions', { projectKey }).then(r => { setVersions(r.versions); setVersion(r.defaultVersion); }).catch(e => setError(e.message));
    invoke('getConfig', { projectKey }).then(setConfig).catch(() => {});
    invoke('spaces').then(r => { setSpaces(r.spaces || []); if (r.spaces?.[0]) setSpace(r.spaces[0].key); }).catch(() => {});
  }, [projectKey]);

  if (!context) return <Spinner label="Loading" />;
  const options = (versions || []).map(v => ({ label: `${v.name}${v.released ? ' (released)' : ''}${v.releaseDate ? ` · due ${v.releaseDate}` : ''}`, value: v.name }));

  const runCheck = guard('check', async () => { setResult(await invoke('check', { projectKey, versionName: version })); });
  const runNotes = guard('notes', async () => { setNotes((await invoke('previewNotes', { projectKey, versionName: version })).markdown); setDraft(null); });
  const runDraft = guard('draft', async () => { setDraft(await invoke('createDraft', { projectKey, versionName: version, spaceKey: space })); });
  const saveConfig = guard('config', async () => { setConfig(await invoke('saveConfig', { projectKey, config })); });

  return (
    <Stack space="space.200">
      <Heading as="h2">ShipCheck · Release readiness for {projectKey}</Heading>
      <Inline space="space.100" alignBlock="end">
        <Box xcss={xcss({ width: '320px' })}>
          <Label labelFor="version">Fix version</Label>
          <Select inputId="version" options={options} value={options.find(o => o.value === version) || null}
            onChange={o => { setVersion(o?.value); setResult(null); setNotes(null); setDraft(null); }} placeholder={versions ? 'Choose a fix version' : 'Loading versions…'} />
        </Box>
        <LoadingButton appearance="primary" isLoading={busy === 'check'} isDisabled={!version} onClick={runCheck}>Run Go / No-Go check</LoadingButton>
      </Inline>
      {error && <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>}
      {versions && versions.length === 0 && <SectionMessage appearance="warning"><Text>This project has no fix versions yet. Create a version in Releases, add issues to it, then come back.</Text></SectionMessage>}

      <Tabs id="shipcheck-tabs">
        <TabList>
          <Tab>Readiness</Tab>
          <Tab>Release notes</Tab>
          <Tab>Rules</Tab>
        </TabList>
        <TabPanel>
          <Box padding="space.200">
            {!result && <Text>Pick a fix version and run the check. ShipCheck scores open blockers, blocked dependencies, high-priority bugs, stories without acceptance criteria, unassigned and stale work.</Text>}
            {result && (
              <Stack space="space.200">
                <Inline space="space.200" alignBlock="center">
                  <Lozenge appearance={result.verdict === 'GO' ? 'success' : 'removed'} isBold>{result.verdict}</Lozenge>
                  <Heading as="h3">Score {result.score}/100</Heading>
                  <Text>{result.done}/{result.total} done · {result.open} open{result.daysToRelease !== null ? ` · ${result.daysToRelease >= 0 ? `${result.daysToRelease} day(s) to release` : `${-result.daysToRelease} day(s) overdue`}` : ''}</Text>
                </Inline>
                <ProgressBar value={result.progress / 100} appearance={result.verdict === 'GO' ? 'success' : 'default'} ariaLabel="Done ratio" />
                <SectionMessage appearance={result.verdict === 'GO' ? 'success' : 'warning'} title="What to do next">
                  <List type="unordered">{result.recommendations.map((r, i) => <ListItem key={String(i)}>{r}</ListItem>)}</List>
                </SectionMessage>
                <DynamicTable caption={`${result.risks.length} risk(s)`}
                  head={{ cells: [{ key: 'k', content: 'Issue' }, { key: 'r', content: 'Risk' }, { key: 'w', content: 'Penalty' }, { key: 'd', content: 'Detail' }] }}
                  rows={result.risks.map((r, i) => ({ key: String(i), cells: [
                    { key: 'k', content: <Link href={`/browse/${r.key}`} openNewTab>{r.key}</Link> },
                    { key: 'r', content: <Lozenge appearance={RULE_APPEARANCE[r.rule] || 'default'}>{result.ruleLabels?.[r.rule] || r.rule}</Lozenge> },
                    { key: 'w', content: `-${r.weight}` },
                    { key: 'd', content: r.detail },
                  ] }))}
                  emptyView="No risks found." />
              </Stack>
            )}
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            <Stack space="space.150">
              <Inline space="space.100">
                <LoadingButton isLoading={busy === 'notes'} isDisabled={!version} onClick={runNotes}>Preview release notes</LoadingButton>
              </Inline>
              {notes && <Box padding="space.150" backgroundColor="color.background.neutral"><Stack space="space.050">{notes.split('\n').map((l, i) => <Text key={String(i)}>{l || ' '}</Text>)}</Stack></Box>}
              {notes && (spaces.length ? (
                <Inline space="space.100" alignBlock="end">
                  <Box xcss={xcss({ width: '260px' })}>
                    <Label labelFor="space">Confluence space</Label>
                    <Select inputId="space" options={spaces.map(s => ({ label: `${s.name} (${s.key})`, value: s.key }))}
                      value={spaces.map(s => ({ label: `${s.name} (${s.key})`, value: s.key })).find(o => o.value === space) || null} onChange={o => setSpace(o?.value)} />
                  </Box>
                  <LoadingButton appearance="primary" isLoading={busy === 'draft'} isDisabled={!space} onClick={runDraft}>Create Confluence draft</LoadingButton>
                </Inline>
              ) : <SectionMessage appearance="information"><Text>Install ShipCheck in Confluence on this site to save these notes as a draft page.</Text></SectionMessage>)}
              {draft && <SectionMessage appearance="success" title="Draft created"><Text>{draft.title} — <Link href={draft.url} openNewTab>open draft in Confluence</Link></Text></SectionMessage>}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box padding="space.200">
            {!config ? <Spinner /> : (
              <Stack space="space.100">
                <Text>Rules are stored per project with Forge storage. A version is GO only when there is no open blocker and the score is at least the GO threshold.</Text>
                {CONFIG_FIELDS.map(([k, label]) => (
                  <Box key={k} xcss={xcss({ width: '320px' })}>
                    <Label labelFor={k}>{label}</Label>
                    <Textfield id={k} type="number" value={String(config[k] ?? '')} onChange={e => setConfig({ ...config, [k]: e.target.value })} />
                  </Box>
                ))}
                <Inline><Button appearance="primary" onClick={saveConfig} isDisabled={busy === 'config'}>Save rules</Button></Inline>
              </Stack>
            )}
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
};

ForgeReconciler.render(<React.StrictMode><App /></React.StrictMode>);

# ShipCheck

Release-readiness for Jira fix versions, built on Atlassian Forge for Codegeist 2026 (Apps for Software Teams + Best Agents).

- **Rovo agent ShipCheck** + actions `check-release` and `draft-release-notes`
- **Jira project page** with Go / No-Go readiness, release notes preview and per-project rules
- Scoring engine in `src/engine` (pure JS, 11 unit tests: `npm test`)

## Run / deploy
```
npm install
forge login            # or FORGE_EMAIL + FORGE_API_TOKEN
forge deploy -e production
forge install -e production -p Jira -s <your-site>.atlassian.net
forge install -e production -p Confluence -s <your-site>.atlassian.net
```
Scopes: read:jira-work, read:jira-user, storage:app, Confluence page/space scopes. No external services or keys.

MIT License.

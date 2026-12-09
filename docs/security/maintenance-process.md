# Keeping GiesChat patched

GiesChat is a fork of LibreChat. Upstream LibreChat publishes security fixes, and we have to bring them into our code ourselves. This page describes how we do that.

## What runs automatically

| What | Where | When | What it does |
|---|---|---|---|
| Security watch | `.github/workflows/security-watch.yml` | Mondays 8:00 CT, and on PRs that change `package-lock.json` | Fails if a high or critical LibreChat advisory is missing from `.github/security/reviewed-advisories.txt`, or if `npm audit` finds high or critical issues in production dependencies. The run summary lists each finding. |
| Dependabot | `.github/dependabot.yml` | Weekly for npm, monthly for the rest | Opens PRs for npm security fixes, and for version bumps in the infra MCP servers, the otel sidecar and GitHub Actions. |

Both run only after they're merged to `main`. Dependabot security PRs also need **Settings > Code security > Dependabot alerts and security updates** turned on, which takes a repo admin.

## When the security watch fails

1. **Open the run summary.** It lists each new advisory, with a link.
2. **Triage each advisory.**
   - Is the fix commit already in our code? Run `git merge-base --is-ancestor <sha> HEAD`.
   - If not, is the vulnerable code in our tree, and can the feature be reached with our config (`librechat.yaml` plus the Azure app settings)?
   - Write the answer in a local `docs/security/advisory-triage-<date>.md`. These notes are gitignored because they name unpatched holes. Share them privately, not in the repo.
3. **Add the GHSA id** to `.github/security/reviewed-advisories.txt`. That clears the check.
4. **If we're exposed, fix it** (next section).

## How we fix an exposed advisory

- **Small fix (under ~200 lines):** backport it. Apply the upstream fix commit on a branch, adapt it to our code, and copy its tests. Put the advisory id in the commit message.
- **Large fix, or one that changes dependencies:** turn the feature off with config if we can (for example `ALLOW_SHARED_LINKS=false`). Then bring the fix in with the next upstream sync.
- **Ship it:** merge to `staging` first. It deploys to the staging slot; check the affected feature there. Then merge to `main`, which deploys to production.

## Upstream syncs

Backports close individual holes. A regular upstream sync keeps us from falling behind (see issue #11). On December 9, 2026, our last sync was July 14, 2026: 3,360 commits and two releases behind.

## Licenses

- GiesChat inherits LibreChat's MIT license (`LICENSE`). Keep that copyright notice.
- Third-party licenses are listed in `docs/licensing/third-party-licenses.md`. Regenerate it after big dependency changes with `node config/license-report.js`.
- **Allowed without review:** MIT, ISC, BSD, Apache-2.0, 0BSD, Unlicense, CC0, BlueOak, Python-2.0.
- **Needs a look before adding:** LGPL, MPL, EPL, CC-BY. These are usually fine, but they come with conditions such as attribution or keeping the library replaceable.
- **Don't add without a decision from the project leads:** GPL, AGPL, SSPL, or no license at all.

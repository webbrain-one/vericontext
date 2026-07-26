# Release

## Ordering

**Publish the npm package before pointing anyone at the plugin marketplace.**

The plugin's hooks resolve their CLI through `npx`. A marketplace ahead of the matching npm
release installs cleanly and then every hook silently no-ops: `claude plugin install` and
`codex plugin add` both report success, and nothing they enable runs. The version test pins
the *numbers* equal across all six locations; it cannot pin the *ordering*. That is a human
step, and it is the same every time:

1. Bump the version everywhere (see below).
2. Tag and let the workflow publish to npm.
3. Confirm the package is live.
4. Only then update docs, announcements, or anything telling people to install the plugin.

## The Gates

`.github/workflows/publish.yml` runs on a `v*` tag, and by `workflow_dispatch` so a failed
release can be retried without moving a tag. In order:

| Gate | Why it is in a *release* build |
|---|---|
| `npm ci` | Resolve from the registry, with no dependency cache — a release should not build against whatever a previous run left behind |
| `npm run typecheck` | — |
| `npm run build` | — |
| `npm run verify` | The tarball ships `skills/`, so publishing documentation with stale citations would be the exact failure this tool exists to prevent |
| sync drift check | Re-runs `npm run sync` and fails if the tree changes. A tag can be cut from any commit, so this re-checks rather than trusting that CI ran on it |
| `npm test` | — |
| publish preflight | Prints whether an OIDC token can be minted, what registry npm resolved, and whether anything wrote a credential into the effective `.npmrc` |
| `npm publish --access public` | — |

<!-- [[vctx:.github/workflows/publish.yml#L1-L76@d427e9ce]] -->

## Trusted Publishing (OIDC)

There is **no npm token anywhere** — not in the repository, not in Actions secrets. GitHub
mints an OIDC token, npm exchanges it for a short-lived publish credential. Nothing exists to
leak, expire, or rotate. Provenance is generated automatically in this mode, so `--provenance`
is not passed.

Requirements, all of which are load-bearing:

- `permissions: id-token: write` on the job. Without it, minting fails.
- A trusted publisher configured on npmjs.com naming this repository **and this workflow
  filename**. npm matches on those, not on what triggered the run.
- npm ≥ 11.5.1, which is why the workflow pins Node 24 — Node 22 LTS still bundles npm 10.
  This is the release environment only; the package's own floor stays at `engines`, and CI
  proves it on Node 20.
- `actions/setup-node@v6`. **Do not downgrade.** v4 writes an `.npmrc` containing
  `_authToken=${NODE_AUTH_TOKEN}`, which with no token in the environment resolves to an
  empty credential; npm then tries that instead of falling back to OIDC.

### The 404 trap

Publishing auth failures surface as a bare **404**, indistinguishable from a typo in the
package name. Three releases were lost to this. The cause turned out to be the simplest one —
**the trusted publisher on npmjs.com did not exist yet** — after two wrong diagnoses that
blamed the tooling.

The preflight step exists so the next person does not repeat that. It separates the three
candidate causes: whether OIDC can mint at all, what registry npm resolved, and whether a
credential was written into the effective `.npmrc`. Check those three before suspecting the
workflow.

## Version Locations

Six, pinned equal by `tests/manifest-consistency.test.ts`:

1. `package.json`
2. `plugins/vericontext/.claude-plugin/plugin.json`
3. `plugins/vericontext/.codex-plugin/plugin.json`
4. `plugins/vericontext/hooks/VERSION`
5. `plugins/vericontext/skills/vericontext/` — via the sync script, which writes `VERSION`
6. the built CLI, which reads `package.json` at build time through tsup `define`

`npm version` updates only the first. The test catches the rest, and has.
<!-- [[vctx:package.json#L1-L52@cf310d32]] -->

## What Ships

`files` is `["dist","skills"]`. Fourteen files. Notably absent: `docs/`, `plugins/`, `src/`,
`tests/`.

`docs/` not shipping is what allows it to carry live citations — its claims are only ever
evaluated in this repository, where they are true. `skills/` shipping is what forces the
opposite rule there. See
[ADR-0005](../adr/0005-no-live-citations-in-distributed-documents.md).

## Checklist

- [ ] Version bumped in all six locations (`npm test` confirms)
- [ ] `CHANGELOG.md` entry, with breaking changes called out and a migration line
- [ ] `npm run sync` run and committed
- [ ] `npm run verify` passes — and check the token *count*, not just the exit code
- [ ] `npm test` passes
- [ ] Tag pushed; publish run green; `npm view vericontext version` confirms
- [ ] Only then: docs, announcements, marketplace instructions

The "count, not exit code" line is not pedantry. Five citations once shipped without their
brackets; they parsed as prose, verified nothing, and `npm run verify` passed the whole time
because there was nothing there to fail.

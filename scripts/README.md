# scripts/

`scripts/` contains executable maintenance and QA scripts.
<!-- [[vctx-exists-dir:scripts/]] -->

## Files

- `sync-plugin-skill.ts`: copies `skills/vericontext/` into
  `plugins/vericontext/skills/vericontext/`, dereferencing symlinks, and writes
  `hooks/VERSION`. The plugin's skill copy is generated output — this script is the only
  thing allowed to write it.

## Usage

- Run via `npm run sync`. CI and the publish workflow re-run it and fail if the result
  differs from what is committed, so drift cannot reach a release.
- Scripts should be deterministic and CI-safe.

## Boundaries

- Keep production business logic in `src/`.
- Keep scripts focused on verification, tooling, or repository automation.

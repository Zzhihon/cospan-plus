# AGENTS.md

> `CLAUDE.md` is a symlink to this file so all coding-agent harnesses share one entry.

## Engineering & Modularity Invariants

1. **Pure ESM & Zero Runtime Dependencies**: Target Node `>=20.6` using `.mjs` modules only, `node:` prefixes for built-ins, and explicit `.mjs` extensions on relative imports. **Never add runtime `dependencies`**; tooling belongs strictly in `devDependencies` and must not enter `package.json` `"files"`.
2. **Thin Entrypoints (`src/cli.mjs`, `src/mcp/cospan-mcp.mjs`)**: Keep entry files strictly to argument/RPC dispatch and public re-exports—never accumulate state persistence, worker execution, diagnostics, or subcommand bodies inside a single file.
3. **Module Responsibilities**:
   - `src/cli/` owns argument parsing, help, update checks, and subcommands. `src/mcp/` owns the self-contained stdio MCP bundle copied into host installs.
   - `src/runtime/targets/` owns configuration, binary discovery, and package paths. `src/runtime/observation.mjs` supplies shared activity tracking. `src/runtime/drivers/` owns harness protocols and CLI contract checks.
   - `src/runtime/jobs/` owns job contracts, state, workers, diagnostics, locking, and process trees. `src/runtime/flow/` owns workflow primitives, the loader, git deltas, and traces. `src/runtime/jobs/isolation.mjs` owns snapshots, worktrees, and accept/reject, and `workspace-lease.mjs` beside it decides who may touch a directory; `src/runtime/targets/write-guard.mjs` owns the OS write guard. `src/runtime/review/` owns pinned multi-model reviews and the decision ledger.
   - `src/hosts/install/` builds host bundles and skill templates. `src/hosts/sidebar/` serves sidebar data and the sidecar. `src/sidecar/server.mjs` launches the sidecar for existing installs. `src/hosts/inbox.mjs` (dispatched work) and `src/hosts/projects.mjs` (project status) build what `cospan inbox`, `cospan overview`, and the Orca plugin in `orca/` show. `web/` contains browser assets shared by the sidecar and the `dsh/` client bundle.
4. **Hard Anti-Bloat Gates**: Every `.mjs` module must stay `<= 600` effective lines (`max-lines`), functions `<= 120` lines (`max-lines-per-function`), nesting `<= 4` (`max-depth`), cyclomatic complexity `<= 20` (`complexity`), with zero circular imports (`import-x/no-cycle`).
5. **Contract Stability**: Preserve CLI flags, job exit codes (`0/2/3/4/5`), `<= 8 KiB` bounded `observe` JSON, out-of-tree `~/.cospan/trajectories/` storage, public exports (`durationToMs`, `repoRoot`, `workspaceStateDir`, `parseCliArgs`, `JOB_EXIT_CODES`, `main`, and `cospan/flow` primitives), and stdio MCP behavior.

## Scenario Routing

Load only the guide for the phase you are in:

| When you are…                                                              | Read                                                                                                                          |
| :------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------- |
| Setting up, running change-surface checks, labeling, or cutting a release  | [`CONTRIBUTING.md`](CONTRIBUTING.md)                                                                                          |
| Adding, updating, or retiring a model shortcut or default                  | [`CONTRIBUTING.md` (§5 Model Update & Retire Checklist)](CONTRIBUTING.md#5-model-update--retire-checklist)                    |
| Writing tests, reusing helpers/fakes, or checking verification blind spots | [`tests/README.md`](tests/README.md)                                                                                          |
| Trimming diff bloat before review or planning architectural cleanup        | [`SIMPLIFY.md`](SIMPLIFY.md)                                                                                                  |
| Reviewing a PR (risk depth, core lenses, findings & convergence)           | [`REVIEW.md`](REVIEW.md)                                                                                                      |
| Filing an issue or writing a human-first PR description                    | [`.github/ISSUE_TEMPLATE/`](.github/ISSUE_TEMPLATE/) & [`.github/PULL_REQUEST_TEMPLATE.md`](.github/PULL_REQUEST_TEMPLATE.md) |

## Base Verification Gate

Run `npm run lint`, `npm run format:check`, and `npm test` before finishing any change (plus `node bin/cospan.mjs install` whenever installer/skill templates or `src/mcp/` change, and `npm run sync:ui` whenever `web/` or `dsh/client-bridge.js` changes).

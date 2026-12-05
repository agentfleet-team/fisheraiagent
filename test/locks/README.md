# Regression locks

Every accepted member-visible behaviour has one row in `registry.json`. Every new ticket adds its lock entries in the same pull request, including newly delivered behaviour. A later ticket that changes an already accepted behaviour updates those entries in the same pull request. A row leaves the registry only with a line in `RETIRED.md` that cites an owner ruling.

`npm run test:locks` fails when a registry entry has no passing test, a listed test is missing or skipped, or the registry loses an entry without that retirement line.

## Tests inside an entry

The guard compares each entry with the same entry in the PR base (`--git-ref`, default `origin/main`). A test is identified by its exact `file` and `name`.

- A test added to an entry is silent.
- A test renamed on purpose records the old name with `renamed_from` (optional string, same entry and same file). The guard then stays silent. `renamed_from` must be non-empty, must differ from the test's own name, and must not name a test that is still listed (exit 2 for the first two, exit 1 for the last).
- A baseline test that is gone and not recorded, while the entry keeps at least its baseline count, prints one line per lost test and exits 0: `locks-guard: REPORT entry "<id>" replaced <file> :: <old name> (n -> m tests)`. Copy every REPORT line into the PR body. The verifier reads each against the test diff.
- A baseline test that is gone and not recorded, while the entry has fewer tests than its baseline, exits 1 unless `RETIRED.md` has a line for it (format below). This is the ratchet: a net loss needs an owner ruling.
- A `--git-ref` that does not resolve to a commit exits 2. An empty baseline is allowed only when the ref resolves and does not contain `test/locks/registry.json`.

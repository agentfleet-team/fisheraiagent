# Regression locks

Every accepted member-visible behaviour has one row in `registry.json`. A later ticket that changes that behaviour adds or updates its lock entries in the same pull request. A row leaves the registry only with a line in `RETIRED.md` that cites an owner ruling.

`npm run test:locks` fails when a registry entry has no passing test, a listed test is missing or skipped, or the registry loses an entry without that retirement line.

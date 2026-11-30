# Changelog fragments

Each pull request that changes shipped code adds one file,
`changes/unreleased/<pr-number>.md` (or `<slug>.md` when it has no number).
Two PRs then never edit the same file, so they merge without a conflict.
The `changelog` CI job (`scripts/check-changelog.mjs`) fails a shipped-code PR
with no new fragment, unless the PR has the `no-changelog` label.

## Format

A first line `### <Category>`, a blank line, then one entry: a `- ` bullet
with its continuation lines indented two spaces. The wording rules are the
same as for CHANGELOG.md (name the Issue, say what a user sees).

Categories: `Added`, `Changed`, `Deprecated`, `Removed`, `Fixed`, `Security`.

```markdown
### Fixed

- Poster page test (agentfleet-team/fisheraiagent#163): the stage-layout test
  waits until animations end before it measures.
```

## Release

`node scripts/release-changelog.mjs --version X.Y.Z [--date YYYY-MM-DD] [--dry-run]`
folds the fragments into CHANGELOG.md as `## [X.Y.Z] - date`, sorted by
category (Added, Changed, Deprecated, Removed, Fixed, Security) and then by
the leading number of the file name. It moves the `[Unreleased]` link, adds
the `[X.Y.Z]` link and deletes the fragments. `--dry-run` prints the new
CHANGELOG.md and changes nothing.

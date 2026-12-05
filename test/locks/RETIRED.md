# Retired regression locks

A lock leaves the registry only with an owner ruling cited on the same line.

Format:

- `` `id` ``: owner ruling YYYY-MM-DD, the ruling text or intent clause.
- `` `id` `` `` `test name` ``: owner ruling YYYY-MM-DD, the ruling text or intent clause. (A single test leaves an entry that stays in the registry.)

The guard matches only list-item lines, and only the exact backticked entry id (and test name). A line for `x-v2` does not retire `x`.

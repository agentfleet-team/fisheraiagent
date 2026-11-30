### Fixed

- Poster page test (agentfleet-team/fisheraiagent#174): the empty-profile job
  test registers its response waiter before the submit, so a fast 202 can no
  longer slip past the wait and time out.

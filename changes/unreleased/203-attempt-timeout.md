### Fixed

- Copy revision (agentfleet-team/fisheraiagent#203): one writer call that
  hangs no longer holds a job for the whole provider timeout. A revise call
  is cut after 60 s and a draft call after 90 s (live successful calls took
  up to 31 s and 64 s); the one retry stays, so the worst case is about
  two limits. The cut call logs `node_fail` with `code: attempt_timeout`
  and `limit_ms`; the member still sees the plain "the provider request
  timed out" line if the retry also hangs. The judge and score calls keep
  their limits.

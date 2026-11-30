### Changed

- Copy job speed (agentfleet-team/fisheraiagent#193): the headline check, the
  fact check and the translation ask Gemini for low thinking, the draft for
  medium, and the fact check no longer writes a reason for a row that passed,
  so versions appear sooner. The delivered versions and the unsupported-claim
  block do not change. The job log now shows the token counts of each model
  call (numbers only).

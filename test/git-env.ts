// Environment for test processes that run git in a fixture directory. Git
// ignores `cwd` when these variables are set (a git hook, or a shell that
// exported them), so a fixture commit would land in the enclosing repository.
const GIT_REPO_VARS = [
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_INDEX_FILE',
  'GIT_COMMON_DIR',
  'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
] as const;

export const isolatedGitEnv = (env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv => {
  const clean = { ...env };
  for (const name of GIT_REPO_VARS) delete clean[name];
  return clean;
};

/**
 * Where the hooks keep per-repository state, and which project a checkout is
 * (E:363).
 *
 * State lives in `<git common dir>/ezmodo/`: outside the working tree, so it
 * is never a stray file in someone's diff and cannot arrive with a clone or a
 * pull, and shared by every worktree of the repository. The MCP server writes
 * the knowledge index there (mcp-server/lib/knowledge-index.js) and the
 * failure-pair hook keeps its history there.
 */

import { readFileSync } from 'fs';
import path, { join } from 'path';
import { safeGit } from './safe-git.js';

// Same shape as the ids lib.js accepts: the id ends up in a file name.
const ID = /^[A-Za-z0-9_-]{1,128}$/;
const MAX_CONFIG_BYTES = 256 * 1024;

/** The repository's git common dir, absolute, or null. */
export function gitCommonDir(cwd, git = safeGit) {
  try {
    return git(['rev-parse', '--path-format=absolute', '--git-common-dir'], cwd) || null;
  } catch {
    return null;
  }
}

/** `<common dir>/ezmodo`, or null outside a git checkout. */
export function repoStateDir(cwd, git = safeGit) {
  const common = gitCommonDir(cwd, git);
  return common ? join(common, 'ezmodo') : null;
}

/**
 * The project a directory belongs to, from `.ezmodo/config.json` in
 * `configDir`: in a monorepo config the first project whose `path` contains
 * `cwd`, else the top-level `projectId` (the MCP server's
 * get_current_project_context rule). Null when it is not a usable id.
 */
export function projectIdFor(configDir, cwd, p = path) {
  try {
    const text = readFileSync(join(configDir, 'config.json'), 'utf-8');
    if (text.length > MAX_CONFIG_BYTES) return null;
    const config = JSON.parse(text);
    let id = config?.projectId;
    if (Array.isArray(config?.projects) && config.projects.length > 0) {
      const rel = p.relative(p.dirname(configDir), cwd).split(p.sep).join('/');
      const match = config.projects.find((proj) => typeof proj?.path === 'string' && rel.startsWith(proj.path));
      if (match?.id) id = match.id;
    }
    return typeof id === 'string' && ID.test(id) ? id : null;
  } catch {
    return null;
  }
}

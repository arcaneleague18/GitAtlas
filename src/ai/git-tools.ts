import type { GitService } from '../services/git.service.js';
import { commitStagedWithGuard } from '../engine/commit-guard.js';
import { checkCancelled } from '../utils/cancellation.js';
import type { PreparedTool, ToolArgs, ToolResult } from './types.js';
import { toolSpec, type ToolName } from './tools.js';

async function repositoryFingerprint(git: GitService): Promise<string> {
  return JSON.stringify(await Promise.all([git.getHead(), git.getStatus()]));
}

export async function prepareGitTool(
  git: GitService, name: string, args: ToolArgs, signal: AbortSignal
): Promise<PreparedTool> {
  if (typeof args.hash === 'string') {
    const hash = (await git.exec(['rev-parse', '--verify', '--end-of-options', args.hash + '^{commit}'])).trim();
    if (!/^[a-f0-9]{40,64}$/i.test(hash)) throw new Error('Could not resolve an unambiguous commit.');
    args = { ...args, hash };
  }
  const spec = toolSpec(name);
  const expected = spec.policy === 'read' ? undefined : await repositoryFingerprint(git);
  return {
    args,
    async execute() {
      checkCancelled(signal);
      if (expected !== undefined && expected !== await repositoryFingerprint(git)) {
        return { success: false, output: 'Repository state changed after preparation. Inspect it again before requesting approval.' };
      }
      checkCancelled(signal);
      return executeGitTool(git, spec.function.name, args, signal);
    },
  };
}

async function executeGitTool(
  git: GitService, name: ToolName, args: Record<string, any>, signal: AbortSignal
): Promise<ToolResult> {
  try {
    switch (name) {
      case 'switch': {
        await git.switchRef(args.ref);
        return { success: true, output: `Switched to '${args.ref}'.` };
      }
      case 'create_branch': {
        await git.createBranch(args.name, args.ref);
        return { success: true, output: `Created branch '${args.name}'${args.ref ? ` at ${args.ref}` : ''}.` };
      }
      case 'delete_branch': {
        await git.deleteBranch(args.name, args.force ?? false);
        return { success: true, output: `Deleted branch '${args.name}'.` };
      }
      case 'merge': {
        await git.merge(args.ref);
        return { success: true, output: `Merged '${args.ref}' into current branch.` };
      }
      case 'rebase': {
        await git.rebase(args.ref);
        return { success: true, output: `Rebased current branch onto '${args.ref}'.` };
      }
      case 'cherry_pick': {
        await git.cherryPick(args.hash);
        return { success: true, output: `Cherry-picked commit ${args.hash.substring(0, 7)}.` };
      }
      case 'revert': {
        await git.revert(args.hash);
        return { success: true, output: `Reverted commit ${args.hash.substring(0, 7)}.` };
      }
      case 'reset': {
        await git.reset(args.hash, args.mode);
        return { success: true, output: `Reset (${args.mode}) to commit ${args.hash.substring(0, 7)}.` };
      }
      case 'create_tag': {
        await git.createTag(args.name, args.ref, args.message);
        return { success: true, output: `Created tag '${args.name}'.` };
      }
      case 'delete_tag': {
        await git.deleteTag(args.name);
        return { success: true, output: `Deleted tag '${args.name}'.` };
      }
      case 'delete_commit': {
        await git.deleteCommit(args.hash);
        return { success: true, output: `Deleted commit ${args.hash.substring(0, 7)}.` };
      }
      case 'reword_commit': {
        const head = await git.getHead();
        const isHead = head.hash === args.hash;
        await git.rewordCommitMessage(args.hash, args.new_message, isHead);
        return { success: true, output: `Reworded commit ${args.hash.substring(0, 7)} to: "${args.new_message}".` };
      }
      case 'push': {
        await git.push(args.branch);
        return { success: true, output: `Pushed${args.branch ? ` branch '${args.branch}'` : ''} to remote.` };
      }
      case 'fetch_remote': {
        await git.fetch(args.remote);
        return { success: true, output: `Fetched from ${args.remote || 'all remotes'}.` };
      }
      case 'commit': {
        const committed = await commitStagedWithGuard(git, args.message, { signal });
        if (!committed) return { success: false, cancelled: true, output: 'Commit cancelled. Stage the intended files and try again.' };
        return { success: true, output: `Created commit: "${args.message}".` };
      }
      case 'apply_stash': {
        await git.applyStash(args.index);
        return { success: true, output: `Applied stash@{${args.index}}.` };
      }
      case 'pop_stash': {
        await git.popStash(args.index);
        return { success: true, output: `Popped stash@{${args.index}}.` };
      }
      case 'drop_stash': {
        await git.dropStash(args.index);
        return { success: true, output: `Dropped stash@{${args.index}}.` };
      }
      case 'stage_files':
      case 'unstage_files': {
        const stage = name === 'stage_files';
        const files: string[] = args.files;
        const label = stage ? 'Staged' : 'Unstaged';
        if (files.includes('*')) {
          await (stage ? git.stageAll() : git.unstageAll());
          return { success: true, output: `${label} all files.` };
        }
        for (const file of files) {
          checkCancelled(signal);
          await (stage ? git.stageFile(file) : git.unstageFile(file));
        }
        return { success: true, output: `${label} ${files.length} file(s): ${files.join(', ')}` };
      }
      case 'discard_changes': {
        await git.discardFile(args.file);
        return { success: true, output: `Discarded changes in '${args.file}'.` };
      }
      case 'purge_file_from_history': {
        const forcePush = args.force_push === true;
        const result = await git.purgeFileFromHistory(args.file, forcePush);
        let output = result;
        if (!forcePush) {
          output += `\n\nHistory has been rewritten locally for every branch. Every rewritten branch (not just the current one) must be force-pushed using the commands listed above, otherwise the remaining remote branches keep the old history.\n\nCRITICAL: Do NOT reset, merge, pull, or fetch from origin before pushing — that would bring the old commits back as a disconnected graph.`;
        }
        return { success: true, output };
      }
      case 'create_stash': {
        await git.createStash(args.message);
        return { success: true, output: `Stashed changes${args.message ? `: "${args.message}"` : ''}.` };
      }
      case 'get_status': {
        const status = await git.getStatus();
        const parts: string[] = [];
        if (status.staged.length > 0) {
          parts.push(`Staged (${status.staged.length}): ${status.staged.map(f => `${f.path} [${f.status}]`).join(', ')}`);
        }
        if (status.modified.length > 0) {
          parts.push(`Modified (${status.modified.length}): ${status.modified.map(f => `${f.path} [${f.status}]`).join(', ')}`);
        }
        if (status.untracked.length > 0) {
          parts.push(`Untracked (${status.untracked.length}): ${status.untracked.join(', ')}`);
        }
        if (status.conflicted.length > 0) parts.push('Conflicted: ' + status.conflicted.map(f => f.path).join(', '));
        const state = await git.getRepositoryState(status);
        parts.unshift('Repository state: ' + state);
        if (status.staged.length + status.modified.length + status.untracked.length + status.conflicted.length === 0) {
          parts.push('Working directory is clean.');
        }
        return { success: true, output: parts.join('\n') };
      }
      case 'get_log': {
        const count = args.max_count ?? 10;
        const commits = await git.getLog(count);
        const logLines = commits.slice(0, count).map(c =>
          `${c.shortHash} | ${c.author} | ${new Date(c.timestamp * 1000).toISOString().split('T')[0]} | ${c.message}`
        );
        return { success: true, output: logLines.join('\n') || 'No commits found.' };
      }
      case 'get_diff': {
        const stats = await git.getDiffStats(args.hash);
        if (stats.length === 0) {
          return { success: true, output: 'No file changes in this commit.' };
        }
        const diffLines = stats.map(f =>
          `${f.path}: +${f.insertions} -${f.deletions}${f.isBinary ? ' (binary)' : ''}`
        );
        return { success: true, output: diffLines.join('\n') };
      }
    }
  } catch (err: any) {
    const errorMsg = err.stderr || err.message || 'Unknown error';
    return { success: false, output: errorMsg };
  }
}

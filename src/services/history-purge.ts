import type { GitCommand, RawHead, RawStatus } from '../engine/types.js';
import { defaultRemote, listRemoteNames } from './git-comparison.js';
import { FIELD_SEP } from './git-history.js';

interface HistoryRepository extends GitCommand {
  getStatus(): Promise<RawStatus>;
  getHead(): Promise<RawHead>;
}

interface PushTarget {
  remote: string;
  branch: string;
  source: string;
}

// Pushing just the current branch leaves old history on other remote refs.
// The next fetch would then restore it as a disconnected graph.
export async function purgeFileFromHistory(git: HistoryRepository, filePath: string, forcePush: boolean = false): Promise<string> {
  const log: string[] = [];

  const remotes = await listRemoteNames(git);
  let fetchSucceeded = false;
  if (remotes.length > 0) {
    try {
      await git.exec(['fetch', '--all', '--prune']);
      fetchSucceeded = true;
      log.push('Fetched all remotes so every remote branch is rewritten.');
    } catch {
      log.push('Warning: Could not fetch remotes before purge. Branches created on the remote since your last fetch will not be rewritten.');
    }
  }

  let didStash = false;
  try {
    const status = await git.getStatus();
    const hasChanges =
      status.staged.length > 0 ||
      status.modified.length > 0 ||
      status.untracked.length > 0;

    if (hasChanges) {
      await git.exec(['stash', 'push', '-u', '-m', 'git-atlas: auto-stash before purge']);
      didStash = true;
      log.push('Stashed uncommitted changes.');
    }
  } catch {
    // If stash fails, try to proceed anyway
  }

  // We must properly quote the file path so the shell eval inside filter-branch doesn't split it on spaces
  const escapedFilePath = filePath.replace(/'/g, "'\\''");
  const filterCmd = `git --literal-pathspecs rm -r --cached --ignore-unmatch -- '${escapedFilePath}'`;
  try {
    await git.exec([
      'filter-branch',
      '--force',
      '--index-filter', filterCmd,
      '--prune-empty',
      '--tag-name-filter', 'cat',
      '--', '--all',
    ], undefined, { FILTER_BRANCH_SQUELCH_WARNING: '1' });
    log.push(`Rewrote Git history — '${filePath}' has been purged from all commits.`);
  } catch (err: any) {
    // filter-branch may print to stderr even on success
    const stderr = err.stderr || '';
    if (stderr.includes('Ref') && stderr.includes('was rewritten')) {
      log.push(`Rewrote Git history — '${filePath}' has been purged from all commits.`);
    } else {
      if (didStash) {
        try { await git.exec(['stash', 'pop']); } catch { /* ignore */ }
      }
      throw new Error(`filter-branch failed: ${stderr || err.message}`);
    }
  }

  if (didStash) {
    try {
      await git.exec(['stash', 'pop']);
      log.push('Restored stashed changes.');
    } catch {
      log.push('Warning: Could not restore stash automatically. Run `git stash pop` manually.');
    }
  }

  try {
    const refsOutput = await git.exec([
      'for-each-ref', '--format=%(refname)', 'refs/original/',
    ]);
    const refs = refsOutput.trim().split('\n').filter(Boolean);
    for (const ref of refs) {
      await git.exec(['update-ref', '-d', ref]);
    }
    log.push('Cleaned up backup refs.');
  } catch {
    // Non-critical — backup refs may not exist
  }

  try {
    await git.exec(['reflog', 'expire', '--expire=now', '--all']);
    await git.exec(['gc', '--prune=now', '--aggressive']);
    log.push('Expired reflogs and garbage collected.');
  } catch {
    log.push('Warning: Git could not finish garbage collection.');
  }

  if (remotes.length > 0) {
    const targets = await collectRewrittenPushTargets(git, remotes, fetchSucceeded);
    if (forcePush) {
      await forcePushRewrittenRefs(git, targets, log);
    } else if (targets.length > 0) {
      log.push(
        `Warning: ${targets.length} remote branch(es) still contain the old history. ` +
        'Fetching or pulling before force-pushing them will bring the old commits back as a disconnected graph. Push them with:\n' +
        targets.map((t) => `  git push --force ${t.remote} ${t.source}:refs/heads/${t.branch}`).join('\n')
      );
    }
  }

  return log.join('\n');
}

/**
 * Determine which rewritten refs must be force-pushed to which remote branch.
 *
 * - Every remote-tracking branch (refs/remotes/<remote>/<branch>) is pushed back
 *   from its rewritten copy, so branches without a local counterpart are synced too.
 * - A local branch tracking <remote>/<branch> takes precedence, since it may
 *   contain commits that were never pushed.
 * - The current branch is published to the default remote if it has no upstream.
 *
 * If the pre-purge fetch failed, remote-tracking refs may be stale (e.g. deleted
 * on the remote), so only local branches are pushed to avoid resurrecting them.
 */
async function collectRewrittenPushTargets(
  git: HistoryRepository,
  remotes: string[],
  includeRemoteTracking: boolean
): Promise<PushTarget[]> {
  const targets = new Map<string, Map<string, string>>(); // remote -> branch -> source ref
  const setTarget = (remote: string, branch: string, source: string) => {
    if (!targets.has(remote)) targets.set(remote, new Map());
    targets.get(remote)!.set(branch, source);
  };

  if (includeRemoteTracking) {
    for (const remote of remotes) {
      try {
        const out = await git.exec(['for-each-ref', '--format=%(refname)', `refs/remotes/${remote}/`]);
        for (const ref of out.trim().split('\n').filter(Boolean)) {
          const branch = ref.slice(`refs/remotes/${remote}/`.length);
          if (!branch || branch === 'HEAD') continue;
          setTarget(remote, branch, ref);
        }
      } catch {
        // Remote has no tracking refs
      }
    }
  }

  try {
    const out = await git.exec([
      'for-each-ref',
      `--format=%(refname:short)${FIELD_SEP}%(upstream:short)`,
      'refs/heads/',
    ]);
    for (const line of out.trim().split('\n').filter(Boolean)) {
      const [local, upstream] = line.split(FIELD_SEP).map((s) => s.trim());
      if (!local || !upstream) continue;
      const remote = remotes.find((r) => upstream.startsWith(`${r}/`));
      if (!remote) continue;
      setTarget(remote, upstream.slice(remote.length + 1), `refs/heads/${local}`);
    }
  } catch {
    // Ignore
  }

  try {
    const head = await git.getHead();
    if (head.branch) {
      const alreadyTargeted = Array.from(targets.values()).some((m) =>
        Array.from(m.values()).includes(`refs/heads/${head.branch}`)
      );
      if (!alreadyTargeted) {
        setTarget(defaultRemote(remotes), head.branch, `refs/heads/${head.branch}`);
      }
    }
  } catch {
    // Detached HEAD
  }

  const result: PushTarget[] = [];
  for (const [remote, branches] of targets) {
    for (const [branch, source] of branches) {
      result.push({ remote, branch, source });
    }
  }
  return result;
}

/**
 * Force-push each rewritten branch individually (so one protected branch does not
 * block the rest), then force-push rewritten tags that already exist on each remote.
 */
async function forcePushRewrittenRefs(
  git: GitCommand,
  targets: PushTarget[],
  log: string[]
): Promise<void> {
  const pushed: string[] = [];
  const failed: string[] = [];

  for (const t of targets) {
    try {
      // Use --force (not --force-with-lease): filter-branch makes the lease info stale
      await git.exec(['push', '--force', t.remote, `${t.source}:refs/heads/${t.branch}`]);
      pushed.push(`${t.remote}/${t.branch}`);
    } catch (err: any) {
      const reason = (err.stderr || err.message || '').toString().trim().split('\n').pop() ?? '';
      failed.push(`${t.remote}/${t.branch}${reason ? ` (${reason})` : ''}`);
    }
  }

  if (pushed.length > 0) {
    log.push(`Force-pushed ${pushed.length} rewritten branch(es): ${pushed.join(', ')}.`);
  }
  if (failed.length > 0) {
    log.push(
      `Warning: Could not force-push ${failed.length} branch(es): ${failed.join('; ')}. ` +
      'These remote branches still contain the old history (check branch protection rules), ' +
      'and fetching them will show a disconnected graph until they are force-pushed.'
    );
  }

  // Tags: filter-branch rewrote them with --tag-name-filter cat. Only update tags the
  // remote already has, so purging never publishes local-only tags.
  const remotesInvolved = Array.from(new Set(targets.map((t) => t.remote)));
  for (const remote of remotesInvolved) {
    try {
      const remoteTagsOut = await git.exec(['ls-remote', '--tags', remote]);
      const remoteTags = new Set(
        remoteTagsOut
          .trim()
          .split('\n')
          .filter(Boolean)
          .map((line) => line.split('\t')[1] ?? '')
          .filter((ref) => ref.startsWith('refs/tags/') && !ref.endsWith('^{}'))
      );
      const localTagsOut = await git.exec(['for-each-ref', '--format=%(refname)', 'refs/tags/']);
      const tagRefspecs = localTagsOut
        .trim()
        .split('\n')
        .filter((ref) => ref && remoteTags.has(ref))
        .map((ref) => `${ref}:${ref}`);
      if (tagRefspecs.length > 0) {
        await git.exec(['push', '--force', remote, ...tagRefspecs]);
        log.push(`Force-pushed ${tagRefspecs.length} rewritten tag(s) to ${remote}.`);
      }
    } catch (err: any) {
      const reason = (err.stderr || err.message || '').toString().trim().split('\n').pop() ?? '';
      log.push(`Warning: Could not force-push rewritten tags to ${remote}${reason ? `: ${reason}` : ''}.`);
    }
  }
}

import type { GitCommand, MergeabilityResult, PushStatusResult } from '../engine/types.js';

export async function listRemoteNames(git: GitCommand): Promise<string[]> {
  try {
    return (await git.exec(['remote'])).trim().split(/\s+/).filter(Boolean);
  } catch {
    return [];
  }
}

export function defaultRemote(remotes: string[]): string {
  return remotes.includes('origin') ? 'origin' : remotes[0] ?? 'origin';
}

export async function upstreamRef(git: GitCommand, branch: string): Promise<string | undefined> {
  try {
    return (await git.exec(['rev-parse', '--abbrev-ref', branch + '@{upstream}'])).trim();
  } catch {
    return undefined;
  }
}

export async function aheadBehind(git: GitCommand, local: string, other: string) {
  const counts = await git.exec(['rev-list', '--left-right', '--count', local + '...' + other]);
  const [ahead, behind] = counts.trim().split(/\s+/).map(Number);
  return { ahead, behind };
}

// Older Git versions lack merge-tree --write-tree. Distinguish an unsupported
// check from a confirmed clean merge so previews can warn the user.
async function checkMergeTree(git: GitCommand, left: string, right: string) {
  try {
    await git.exec(['merge-tree', '--write-tree', left, right]);
    return { hasConflicts: false, files: [] as string[] };
  } catch (error: any) {
    const output = (error.stdout ?? '') + '\n' + (error.stderr ?? '');
    if (!output.includes('CONFLICT')) return undefined;
    const files = new Set<string>();
    for (const line of output.split('\n')) {
      const conflict = line.match(/CONFLICT\s+\([^)]+\):\s+(.+)/i)?.[1];
      if (!conflict) continue;
      const path = conflict.match(/^Merge conflict in (.+)/i)?.[1]
        ?? conflict.match(/^(.+?) deleted in /i)?.[1]
        ?? conflict.split(/\s+/)[0];
      if (path) files.add(path.trim());
    }
    return { hasConflicts: true, files: [...files] };
  }
}

export async function checkMergeability(
  git: GitCommand, ref: string, action: 'merge' | 'rebase',
): Promise<MergeabilityResult> {
  try {
    const counts = await aheadBehind(git, 'HEAD', ref);
    const { ahead, behind } = counts;
    const ready = { canMerge: true, conflictFiles: [], aheadBehind: counts };
    if (!behind) {
      const message = action === 'rebase'
        ? 'Current branch is already based on this ref. Nothing to rebase.'
        : 'Already up to date. Nothing to merge.';
      return { ...ready, status: 'up-to-date', message };
    }
    if (!ahead) {
      const count = behind + (behind === 1 ? ' commit' : ' commits');
      const message = action === 'rebase'
        ? 'Fast-forward rebase possible. Current branch will advance by ' + count + '.'
        : 'Fast-forward merge possible. ' + count + ' will be added.';
      return { ...ready, status: 'fast-forward', message };
    }

    const conflicts = await checkMergeTree(git, 'HEAD', ref);
    if (conflicts?.hasConflicts) {
      const count = conflicts.files.length;
      const description = count ? count + (count === 1 ? ' file has conflicts.' : ' files have conflicts.') : 'There are conflicts.';
      return {
        canMerge: false,
        status: 'conflicts',
        conflictFiles: conflicts.files,
        aheadBehind: counts,
        message: 'Cannot ' + action + ' automatically. ' + description,
      };
    }

    const message = !conflicts
      ? (action === 'merge' ? 'Merge' : 'Rebase') + ' check completed. Conflicts may still occur.'
      : action === 'rebase'
        ? 'Able to rebase cleanly. ' + ahead + (ahead === 1 ? ' commit' : ' commits') + ' will be replayed.'
        : 'Able to merge. These branches can be automatically merged.';
    return { ...ready, status: 'clean', message };
  } catch (error) {
    return {
      canMerge: false, status: 'error', conflictFiles: [], aheadBehind: { ahead: 0, behind: 0 },
      message: 'Could not check ' + action + ' status: ' + (error instanceof Error ? error.message : String(error)),
    };
  }
}

export async function checkPushStatus(git: GitCommand, branch?: string): Promise<PushStatusResult> {
  const initial = {
    isRemoteUpdated: false,
    aheadBehind: { ahead: 0, behind: 0 },
    conflictFiles: [],
    hasConflicts: false,
  };

  try {
    if (!branch) {
      return {
        ...initial,
        status: 'error',
        message: 'Cannot check remote status: HEAD is detached or no branch is selected.',
      };
    }

    const remotes = await listRemoteNames(git);
    if (remotes.length === 0) {
      return {
        ...initial,
        status: 'no-remote',
        message: 'No remote repository configured.',
      };
    }

    let upstream = await upstreamRef(git, branch);
    const slash = upstream?.indexOf('/') ?? -1;
    let remote = upstream && slash > 0 ? upstream.slice(0, slash) : '';
    let remoteBranch = upstream && slash > 0 ? upstream.slice(slash + 1) : '';
    if (!remote || !upstream) {
      remote = defaultRemote(remotes);
      remoteBranch = branch;
      upstream = `${remote}/${remoteBranch}`;

      try {
        const lsOut = (await git.exec(
          ['ls-remote', '--heads', remote, remoteBranch],
          undefined,
          { GIT_TERMINAL_PROMPT: '0' },
          7000
        )).trim();

        if (!lsOut) {
          return {
            ...initial,
            status: 'new-branch',
            message: `New branch. Push will publish "${branch}" to "${remote}".`,
            remoteBranch: upstream,
          };
        }
      } catch {
        return {
          ...initial,
          status: 'unreachable',
          message: 'Could not reach remote repository (offline or remote unreachable).',
          remoteBranch: upstream,
        };
      }
    }

    const refspec = '+refs/heads/' + remoteBranch + ':refs/remotes/' + remote + '/' + remoteBranch;
    // Servers may reject an explicit refspec but accept a regular fetch.
    let fetchSuccess = false;
    for (const args of [['fetch', remote, refspec], ['fetch', remote]]) {
      try {
        await git.exec(args, undefined, { GIT_TERMINAL_PROMPT: '0' }, 8000);
        fetchSuccess = true;
        break;
      } catch {
        // If offline, the existing tracking ref can still inform the preview.
      }
    }

    try {
      await git.exec(['rev-parse', '--verify', upstream]);
    } catch {
      return {
        ...initial,
        status: fetchSuccess ? 'new-branch' : 'unreachable',
        message: fetchSuccess
          ? `New branch. Ready to publish "${branch}" to "${remote}".`
          : 'Could not reach remote repository (offline or remote unreachable).',
        remoteBranch: upstream,
      };
    }

    let ahead = 0;
    let behind = 0;
    try {
      ({ ahead, behind } = await aheadBehind(git, branch, upstream));
    } catch (revErr: any) {
      return {
        ...initial,
        status: 'error',
        message: `Could not compare branch with remote: ${revErr.message || 'Unknown error'}`,
        remoteBranch: upstream,
      };
    }

    if (behind === 0 && ahead === 0) {
      return {
        ...initial,
        status: 'up-to-date',
        message: fetchSuccess
          ? 'Remote repository is up to date with local branch. Nothing to push.'
          : 'Up to date based on local tracking branch (remote unreachable).',
        remoteBranch: upstream,
      };
    }

    if (behind === 0 && ahead > 0) {
      return {
        ...initial,
        status: 'up-to-date',
        aheadBehind: { ahead, behind },
        message: fetchSuccess
          ? `Remote is up to date. Ready to push ${ahead} commit${ahead !== 1 ? 's' : ''}.`
          : `Ready to push ${ahead} commit${ahead !== 1 ? 's' : ''} (based on local tracking ref).`,
        remoteBranch: upstream,
      };
    }

    if (ahead === 0) {
      return {
        isRemoteUpdated: true,
        status: 'behind',
        aheadBehind: { ahead: 0, behind },
        conflictFiles: [],
        hasConflicts: false,
        message: `Remote repository has been updated (${behind} commit${behind !== 1 ? 's' : ''} behind). Pull latest changes before pushing.`,
        remoteBranch: upstream,
      };
    }

    const conflicts = await checkMergeTree(git, branch, upstream);
    const conflictFiles = conflicts?.files ?? [];
    const hasConflicts = conflicts?.hasConflicts ?? false;

    if (hasConflicts) {
      return {
        isRemoteUpdated: true,
        status: 'diverged',
        aheadBehind: { ahead, behind },
        conflictFiles,
        hasConflicts: true,
        message: conflictFiles.length > 0
          ? `Remote was updated (${behind} behind, ${ahead} ahead). ${conflictFiles.length} file conflict${conflictFiles.length !== 1 ? 's' : ''} detected.`
          : `Remote was updated (${behind} behind, ${ahead} ahead). Conflicts detected. Pull or rebase before pushing.`,
        remoteBranch: upstream,
      };
    }

    return {
      isRemoteUpdated: true,
      status: 'diverged',
      aheadBehind: { ahead, behind },
      conflictFiles,
      hasConflicts: false,
      message: `Remote repository has new changes (${behind} commit${behind !== 1 ? 's' : ''} behind, ${ahead} ahead). Pull or rebase before pushing.`,
      remoteBranch: upstream,
    };
  } catch (err: any) {
    return {
      ...initial,
      status: 'error',
      message: `Could not check remote status: ${err.message || 'Unknown error'}`,
    };
  }
}

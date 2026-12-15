import type { GitCommand, RawCommit } from '../engine/types.js';

export const FIELD_SEP = '\x1f';
const RECORD_SEP = '\x1e';
const LOG_FORMAT = ['%H', '%h', '%P', '%an', '%ae', '%at', '%s', '%D'].join(FIELD_SEP);

// Session commits shared with ordinary refs still belong to the repository.
const AGENT_REFS = 'refs/agents/*';
const EXCLUDE_AGENTS = '--exclude=' + AGENT_REFS;
export const REPOSITORY_REFS = ['--exclude=refs/stash', EXCLUDE_AGENTS, '--all'];
export const SESSION_REFS = ['--glob=' + AGENT_REFS, '--not', EXCLUDE_AGENTS, '--all'];

export async function readCommits(git: GitCommand, maxCount: number | undefined, revisions: string[]): Promise<RawCommit[]> {
  const stdout = await git.exec([
    'log',
    ...(maxCount === undefined ? [] : ['--max-count=' + maxCount]),
    '--format=' + RECORD_SEP + LOG_FORMAT,
    ...revisions,
  ]);

  const records = stdout
    .split(RECORD_SEP)
    .map((r) => r.trim())
    .filter(Boolean);

  return records.map((record) => {
    const fields = record.split(FIELD_SEP);
    return {
      hash: fields[0] ?? '',
      shortHash: fields[1] ?? '',
      parentHashes: (fields[2] ?? '').split(' ').filter(Boolean),
      author: fields[3] ?? '',
      authorEmail: fields[4] ?? '',
      timestamp: parseInt(fields[5] ?? '0', 10),
      message: fields[6] ?? '',
      refs: fields[7] ?? '',
    };
  });
}

// Match the HEAD reflog against Git's full reachability walk. A truncated
// graph cannot tell whether a commit is protected by another ref.
export async function lostEntries(git: GitCommand): Promise<Map<string, number[]>> {
  const unreachable = new Set((await git.exec(['rev-list', '--reflog', '--not', '--all'])).split(/\r?\n/).filter(Boolean));
  const lost = new Map<string, number[]>();
  if (!unreachable.size) return lost;
  // Git can skip unreadable records, leaving gaps in the HEAD selectors.
  const entries = await git.exec(['reflog', 'show', '--format=%gD %H', 'HEAD']);
  for (const [, index, hash] of entries.matchAll(/^HEAD@\{(\d+)\} ([0-9a-f]+)$/gm)) {
    if (!unreachable.has(hash)) continue;
    const indexes = lost.get(hash) ?? [];
    indexes.push(Number(index));
    lost.set(hash, indexes);
  }
  return lost;
}

export async function deleteLostEntries(git: GitCommand, hashes: readonly string[]): Promise<void> {
  const lost = await lostEntries(git);
  const indexes = [...new Set(hashes)].flatMap(hash => {
    const matches = lost.get(hash);
    if (!matches) throw new Error('Lost commits changed. Refresh and select them again.');
    return matches.map(index => ({ index, hash }));
  });
  // Oldest first so removing an entry never shifts a pending selector.
  indexes.sort((a, b) => b.index - a.index);
  for (let i = 0; i < indexes.length; i += 500) {
    const batch = indexes.slice(i, i + 500);
    const selectors = batch.map(({ index }) => 'HEAD@{' + index + '}');
    const actual = (await git.exec(['rev-parse', ...selectors])).trim().split(/\r?\n/);
    if (batch.some(({ hash }, i) => actual[i] !== hash)) {
      throw new Error('HEAD reflog changed. Refresh and select lost commits again.');
    }
    await git.exec(['reflog', 'delete', '--rewrite', ...selectors]);
  }
}

export async function readLostCommits(git: GitCommand, limit: number, known: Set<string>): Promise<RawCommit[]> {
  const lost = await lostEntries(git);
  const hashes = [...lost.keys()].filter(hash => !known.has(hash)).slice(0, limit);
  // Bound argument length on Windows even when the graph loads 10,000 commits.
  const batchSize = 100;
  const results: RawCommit[] = [];
  for (let i = 0; i < hashes.length; i += batchSize) {
    const batch = hashes.slice(i, i + batchSize);
    try {
      const commits = await readCommits(git, batch.length, ['--no-walk', ...batch]);
      for (const commit of commits) results.push({ ...commit, isOrphaned: true });
    } catch {
      // A reflog object can be pruned between enumeration and lookup.
      continue;
    }
  }
  return results;
}

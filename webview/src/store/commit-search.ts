import type { Node } from '@xyflow/react';
import type { CommitCard } from './flow-graph';

export function indexCommits(nodes: Node[]) {
  const commits = nodes.filter(node => node.type === 'commit').map(node => node.data as unknown as CommitCard);
  const head = commits.find(c => c.isHead);
  const recent = commits.filter(c => !c.isHead).sort((a, b) => b.timestamp - a.timestamp).slice(0, 15);

  function search(query: string): CommitCard[] {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const includes = (text: string) => text.toLowerCase().includes(q);
    const matches = [];
    for (const commit of commits) {
      const rank = commit.tags.some(includes) ? 0
        : includes(commit.hash) || includes(commit.shortHash) ? 1
        : commit.branches.some(includes) || includes(commit.message) ? 2 : -1;
      if (rank !== -1) matches.push({ commit, rank: commit.isHead ? -1 : rank });
    }
    return matches.sort((a, b) => a.rank - b.rank || b.commit.timestamp - a.commit.timestamp)
      .slice(0, 50).map(m => m.commit);
  }

  return { head, recent, search };
}

import type { GitService } from '../services/git.service.js';
import type { GraphNode, NodeDetails } from '../engine/types.js';

export async function nodeDetails(git: GitService, node: GraphNode): Promise<NodeDetails> {
  const details = { nodeId: node.id, kind: node.kind, label: node.label };
  const { data } = node;
  switch (data.kind) {
    case 'stash': return { ...details, stashIndex: data.index };
    case 'commit': {
      const [diffStats, coAuthors] = await Promise.all([git.getDiffStats(data.hash), git.getCoAuthors(data.hash)]);
      return {
        ...details,
        hash: data.hash,
        author: data.author,
        authorEmail: data.authorEmail,
        ...(coAuthors.length ? { coAuthors } : {}),
        timestamp: data.timestamp,
        message: data.message,
        parentHashes: data.parentHashes,
        branches: data.branches,
        tags: data.tags,
        diffStats,
        totalFilesChanged: diffStats.length,
        totalInsertions: diffStats.reduce((sum, f) => sum + f.insertions, 0),
        totalDeletions: diffStats.reduce((sum, f) => sum + f.deletions, 0),
      };
    }
    case 'working-directory': {
      const { staged, modified, untracked, conflicted } = data;
      const files = [...staged, ...modified, ...untracked, ...conflicted];
      return {
        ...details,
        message: `${staged.length} staged, ${modified.length} modified, ${untracked.length} untracked, ${conflicted.length} conflicted`,
        diffStats: files.map(file => ({
          path: typeof file === 'string' ? file : file.path, insertions: 0, deletions: 0, isBinary: false,
        })),
        totalFilesChanged: files.length,
        totalInsertions: 0,
        totalDeletions: 0,
        workingDirectoryStatus: { staged, modified, untracked, conflicted },
      };
    }
    default: return details;
  }
}

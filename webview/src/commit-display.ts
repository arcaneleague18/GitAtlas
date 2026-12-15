import type { GitHubContext } from './types';

export function getCommitGitHub(context: GitHubContext | null, hash: string, branches: readonly string[]) {
  const seen = new Set<number>();
  const prs = [];
  for (const branch of branches) {
    const pr = context?.pullRequests[branch.replace(/^origin\//, '')];
    if (pr && !seen.has(pr.number)) {
      seen.add(pr.number);
      prs.push(pr);
    }
  }
  return { ciStatus: context?.commitStatuses[hash], prs };
}

export function getTimeAgo(unixTimestamp: number): string {
  if (!unixTimestamp) return '';
  const sec = unixTimestamp > 1e11 ? Math.floor(unixTimestamp / 1000) : unixTimestamp;
  const now = Math.floor(Date.now() / 1000);
  const diff = Math.max(0, now - sec);
  if (diff < 60) return 'just now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
  if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`;
  if (diff < 31536000) return `${Math.floor(diff / 2592000)}mo ago`;
  return `${Math.floor(diff / 31536000)}y ago`;
}

export function getCommitFullDate(unixTimestamp: number): string {
  if (!unixTimestamp) return '';
  const ms = unixTimestamp < 1e11 ? unixTimestamp * 1000 : unixTimestamp;
  return new Date(ms).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

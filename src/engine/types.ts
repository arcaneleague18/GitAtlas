export type * from '../shared/graph.js';
import type { FileChange } from '../shared/graph.js';

export interface GitCommand {
  exec(args: string[], cwd?: string, env?: Record<string, string>, timeoutMs?: number): Promise<string>;
}

export interface RawCommit {
  isOrphaned?: boolean;
  hash: string;
  shortHash: string;
  parentHashes: string[];
  author: string;
  authorEmail: string;
  timestamp: number;
  message: string;
  refs: string;
}

export interface RawBranch {
  name: string;
  isRemote: boolean;
  isCurrent: boolean;
  upstream: string | null;
  tipHash: string;
  aheadBehind: { ahead: number; behind: number } | null;
}

export interface RawTag {
  name: string;
  targetHash: string;
  message: string | null;
  tagger: string | null;
  date: number | null;
}

export interface RawStash {
  index: number;
  message: string;
  hash: string;
  timestamp: number;
  parentHash: string;
}

export interface RawStatus {
  modified: FileChange[];
  staged: FileChange[];
  untracked: string[];
  conflicted: FileChange[];
}

export interface RawHead {
  hash: string;
  branch: string | null;
  isDetached: boolean;
}

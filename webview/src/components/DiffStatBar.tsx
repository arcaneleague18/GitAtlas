import React, { ReactNode } from 'react';
import GlobeIcon from '../../../resources/icons/globe.svg';
import { postMessage } from '../vscode';
import type { DiffFileStat } from '../types';

interface DiffStatBarProps {
  stat: DiffFileStat;
  maxChanges: number;
  commitHash?: string;
}

function DiffStatBarComponent({ stat, maxChanges, commitHash }: DiffStatBarProps) {
  const total = stat.insertions + stat.deletions;
  const barWidth = maxChanges > 0 ? Math.min((total / maxChanges) * 100, 100) : 0;
  const insertPct = total > 0 ? (stat.insertions / total) * 100 : 0;

  const fileName = stat.path.split('/').pop() ?? stat.path;
  const dirPath = stat.path.includes('/')
    ? stat.path.substring(0, stat.path.lastIndexOf('/'))
    : '';
  const ext = fileName.includes('.') ? fileName.split('.').pop() : '';
  const fileIcon = getFileIcon(ext ?? '');

  const handleClick = () => {
    if (commitHash) {
      postMessage({
        type: 'show-diff',
        commitHash,
        filePath: stat.path,
      });
    }
  };

  return (
    <div
      className={`diff-stat-row ${commitHash ? 'clickable' : ''}`}
      onClick={handleClick}
      title={commitHash ? `Click to view diff for ${stat.path}` : stat.path}
    >
      <div className="diff-stat-file">
        <span className="diff-stat-icon">{fileIcon}</span>
        <span className="diff-stat-name" title={stat.path}>
          {fileName}
        </span>
        {dirPath && (
          <span className="diff-stat-dir" title={stat.path}>
            {dirPath}
          </span>
        )}
      </div>
      <div className="diff-stat-numbers">
        {commitHash && !stat.isBinary && (
          <button type="button" title="Show Git blame at this commit" onClick={event => {
            event.stopPropagation();
            postMessage({ type: 'show-blame', commitHash, filePath: stat.path });
          }}>Blame</button>
        )}
        {stat.isBinary ? (
          <span className="diff-stat-binary">BIN</span>
        ) : (
          <>
            {stat.insertions > 0 && (
              <span className="diff-stat-add">+{stat.insertions}</span>
            )}
            {stat.deletions > 0 && (
              <span className="diff-stat-del">−{stat.deletions}</span>
            )}
          </>
        )}
      </div>
      <div className="diff-stat-bar-container">
        <div
          className="diff-stat-bar"
          style={{ width: `${barWidth}%` }}
        >
          <div
            className="diff-stat-bar-insert"
            style={{ width: `${insertPct}%` }}
          />
          <div
            className="diff-stat-bar-delete"
            style={{ width: `${100 - insertPct}%` }}
          />
        </div>
      </div>
    </div>
  );
}

function getFileIcon(ext: string): ReactNode {
  const icons: Record<string, ReactNode> = {
    ts: '🟦',
    tsx: '⚛',
    js: '🟨',
    jsx: '⚛',
    css: '🎨',
    html: <img src={GlobeIcon} style={{ width: '1.2em', height: '1.2em', verticalAlign: 'middle' }} alt="HTML" />,
    json: '📋',
    md: '📝',
    svg: '🖼',
    png: '🖼',
    jpg: '🖼',
    gif: '🖼',
    py: '🐍',
    rs: '🦀',
    go: '🐹',
    lock: '🔒',
  };
  return icons[ext] ?? '📄';
}

export const DiffStatBar = React.memo(DiffStatBarComponent);


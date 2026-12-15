import type { ReactNode } from 'react';
import type { NodeDetails } from '../types';
import { postMessage } from '../vscode';
import GlobeIcon from '../../../resources/icons/globe.svg';

export function workingChanges(status: NodeDetails['workingDirectoryStatus']) {
  const { staged = [], modified = [], untracked = [], conflicted = [] } = status ?? {};
  const stagedPaths = new Set(staged.map(f => f.path));
  const allFiles = [
    ...staged.map(file => ({ ...file, isStaged: true })),
    ...modified.filter(f => !stagedPaths.has(f.path)).map(file => ({ ...file, isStaged: false })),
    ...untracked.filter(path => !stagedPaths.has(path)).map(path => ({ path, status: 'untracked', isStaged: false })),
  ];
  return { allFiles, conflictedFiles: conflicted, totalCount: allFiles.length + conflicted.length, stagedCount: staged.length };
}

function FilePath({ path }: { path: string }) {
  return (
    <>
      <span className="file-icon">{getFileIcon(path)}</span>
      <span className="file-path" title={path} onClick={() => postMessage({ type: 'open-file', path })}>
        <span className="file-basename">{getBasename(path)}</span>
        <span className="file-dir">{getDirname(path)}</span>
      </span>
    </>
  );
}

function toggleStage({ path, isStaged }: { path: string; isStaged: boolean }) {
  postMessage({ type: isStaged ? 'unstage-file' : 'stage-file', path });
}

export function WorkingChanges({ allFiles, conflictedFiles, totalCount }: ReturnType<typeof workingChanges>) {
  return (
    <>
      {conflictedFiles.length > 0 && (
        <div className="changes-section conflicted-section">
          <div className="changes-header" style={{ borderBottomColor: 'rgba(248, 81, 73, 0.3)' }}>
            <div className="changes-title-group">
              <span className="changes-title" style={{ color: '#f85149' }}>Conflicted</span>
              <span className="changes-count-badge" style={{ background: 'rgba(248, 81, 73, 0.15)', color: '#f85149' }}>
                {conflictedFiles.length}
              </span>
            </div>
          </div>
          <div className="changes-file-list">
            {conflictedFiles.map((file) => (
              <div key={file.path} className="file-change-row is-conflicted">
                <FilePath path={file.path} />
                <span className="file-status-tag conflicted" style={{ color: '#f85149', background: 'transparent' }}>
                  !
                </span>
                <div className="file-row-actions">
                  <button
                    className="row-action-btn"
                    title="Open Merge Editor"
                    onClick={() => postMessage({ type: 'open-file', path: file.path })}
                  >
                    Resolve
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="changes-section">
        <div className="changes-header">
          <div className="changes-title-group">
            <span className="changes-title">Changes</span>
            <span className="changes-count-badge">{totalCount}</span>
          </div>
          <div className="changes-header-actions">
            <button
              className="icon-action-btn discard"
              title="Discard All Changes"
              onClick={() => postMessage({ type: 'discard-all' })}
            >
              ↺
            </button>
            <button
              className="icon-action-btn"
              title="Stage All Changes"
              onClick={() => postMessage({ type: 'stage-all' })}
            >
              +
            </button>
            <button
              className="icon-action-btn"
              title="Unstage All Changes"
              onClick={() => postMessage({ type: 'unstage-all' })}
            >
              −
            </button>
          </div>
        </div>

        <div className="changes-file-list">
          {allFiles.map((file) => (
            <div
              key={file.path}
              className={`file-change-row ${file.isStaged ? 'is-staged' : ''}`}
            >
              <input
                type="checkbox"
                className="file-checkbox"
                checked={file.isStaged}
                onChange={() => toggleStage(file)}
              />
              <FilePath path={file.path} />
              <span className={`file-status-tag ${file.status}`}>
                {getStatusLetter(file.status)}
              </span>
              <div className="file-row-actions">
                <button
                  className="row-action-btn"
                  title={file.isStaged ? 'Unstage' : 'Stage'}
                  onClick={() => toggleStage(file)}
                >
                  {file.isStaged ? '−' : '+'}
                </button>
                <button
                  className="row-action-btn discard"
                  title="Discard Changes"
                  onClick={() => postMessage({ type: 'discard-file', path: file.path })}
                >
                  ↺
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </>
  );
}

function getBasename(path: string): string {
  const parts = path.split(/[/\\]/);
  return parts.pop() || path;
}

function getDirname(path: string): string {
  const parts = path.split(/[/\\]/);
  parts.pop();
  return parts.length > 0 ? parts.join('\\') : '';
}

function getStatusLetter(status: string): string {
  switch (status) {
    case 'modified': return 'M';
    case 'added': return 'A';
    case 'deleted': return 'D';
    case 'renamed': return 'R';
    case 'conflicted': return '!';
    case 'untracked': return 'U';
    default: return 'M';
  }
}

function getFileIcon(path: string): ReactNode {
  const ext = path.split('.').pop()?.toLowerCase();
  switch (ext) {
    case 'ts': case 'tsx': return '🟦';
    case 'js': case 'jsx': return '🟨';
    case 'css': case 'scss': return '{}';
    case 'json': return '⚙️';
    case 'md': return '📝';
    case 'html': return <img src={GlobeIcon} style={{ width: '1.2em', height: '1.2em', verticalAlign: 'middle' }} alt="HTML" />;
    case 'py': return '🐍';
    default: return '📄';
  }
}

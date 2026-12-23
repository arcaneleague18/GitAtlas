import { applyRebaseAction, needsPreviousCommit, normalizeRebase } from '../../../src/shared/rebase';
import { useVSCodeMessage } from '../hooks/useVSCodeMessage';
import { getTimeAgo } from '../commit-display';
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { motion } from 'framer-motion';
import type { RebaseCommitItem, RebaseAction } from '../types';

interface InteractiveRebaseModalProps {
  initialSelection: ReadonlySet<string>;
  baseRef: string;
  targetLabel?: string;
  currentBranch: string | null;
  commits: RebaseCommitItem[];
  isLoading: boolean;
  error?: string;
  onExecute: (items: RebaseCommitItem[], options: { autostash: boolean; rebaseMerges: boolean }) => void;
  onCancel: () => void;
}

const ACTION_OPTIONS: { value: RebaseAction; label: string; description: string }[] = [
  { value: 'pick', label: 'pick', description: 'Use commit as-is' },
  { value: 'reword', label: 'reword', description: 'Use commit, but edit message' },
  { value: 'edit', label: 'edit', description: 'Stop to amend commit' },
  { value: 'squash', label: 'squash', description: 'Meld into previous commit' },
  { value: 'fixup', label: 'fixup', description: 'Meld into previous, discard log' },
  { value: 'drop', label: 'drop', description: 'Remove commit entirely' },
];

function InteractiveRebaseModalComponent({
  initialSelection,
  baseRef,
  targetLabel,
  currentBranch,
  commits,
  isLoading,
  error,
  onExecute,
  onCancel,
}: InteractiveRebaseModalProps) {
  const [selected, setSelected] = useState(initialSelection);
  const [items, setItems] = useState<RebaseCommitItem[]>([]);
  const [autostash, setAutostash] = useState(true);
  const [rebaseMerges, setRebaseMerges] = useState(false);
  const [showTodoPreview, setShowTodoPreview] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [executeError, setExecuteError] = useState<string | undefined>(undefined);

  useEffect(() => {
    setSelected(initialSelection);
    setItems(normalizeRebase(commits));
    setIsExecuting(false);
    setExecuteError(undefined);
  }, [commits, initialSelection]);

  useVSCodeMessage(msg => {
    if (msg.type !== 'interactive-rebase-result') return;
    setIsExecuting(false);
    if (!msg.success) setExecuteError(msg.error);
  });

  const shortBase = baseRef.length > 12 ? baseRef.substring(0, 7) : baseRef;
  const displayTarget = targetLabel || shortBase;

  const move = useCallback((index: number, offset: -1 | 1) => {
    setItems(previous => {
      const target = index + offset;
      if (!previous[target]) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return normalizeRebase(next);
    });
  }, []);

  const handleActionChange = useCallback((index: number, action: RebaseAction) => {
    setItems(previous => {
      const next = [...previous];
      const item = previous[index]!;
      next[index] = {
        ...item,
        action,
        newMessage: action === 'reword' ? (item.newMessage ?? item.subject) : item.newMessage,
      };
      return normalizeRebase(next);
    });
  }, []);

  const handleMessageChange = useCallback((index: number, newMessage: string) => {
    setItems(previous => previous.map((item, i) => i === index ? { ...item, newMessage } : item));
  }, []);

  const handleReset = useCallback(() => {
    setSelected(new Set());
    setItems(commits.map((c) => ({ ...c, action: 'pick', newMessage: undefined })));
    setExecuteError(undefined);
  }, [commits]);

  const firstRetained = items.findIndex(item => item.action !== 'drop');
  const isValid = firstRetained !== -1 && !error;
  function toggle(hash: string) {
    setSelected(previous => {
      const next = new Set(previous);
      if (!next.delete(hash)) next.add(hash);
      return next;
    });
  }

  const todoPreviewText = useMemo(() => items.map(item => {
    const target = item.shortHash + ' ' + item.subject;
    if (item.action === 'reword' && item.newMessage && item.newMessage.trim() !== item.subject.trim()) {
      return 'pick ' + target + '\nexec git commit --amend -F <msg-file>';
    }
    return item.action + ' ' + target;
  }).join('\n'), [items]);

  const handleStartRebase = () => {
    if (!isValid || isExecuting) return;
    setIsExecuting(true);
    setExecuteError(undefined);
    onExecute(items, { autostash, rebaseMerges });
  };

  return (
    <motion.div
      className="interactive-rebase-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onCancel}
    >
      <motion.div
        className="interactive-rebase-modal"
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 15 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="interactive-rebase-header">
          <div className="interactive-rebase-title-group">
            <span className="interactive-rebase-icon">⤴</span>
            <span className="interactive-rebase-title">Interactive Rebase</span>
            <span className="interactive-rebase-badge">
              {initialSelection.size ? 'from' : 'onto'} {displayTarget}
            </span>
            {currentBranch && (
              <span className="interactive-rebase-badge" style={{ background: 'rgba(63, 185, 80, 0.15)', color: '#3fb950' }}>
                {currentBranch}
              </span>
            )}
          </div>
          <button
            className="interactive-rebase-close-btn"
            onClick={onCancel}
            title="Cancel (Esc)"
          >
            ✕
          </button>
        </div>

        <div className="interactive-rebase-body">
          <div className="interactive-rebase-instructions">
            Reorder commits or change actions to rewrite the history of <strong>{currentBranch ?? 'HEAD'}</strong>.
            Commits run top to bottom. Ctrl/Cmd-click rows or use the checkboxes to select commits.
            Squash and fixup move selected commits together and fold them into the first selected row.
            {selected.size > 0 && items.length > 0 && (
              <div className="rebase-bulk">
                <strong>{selected.size} selected</strong>
                {ACTION_OPTIONS.map(({ value, label, description }) => (
                  <button key={value} title={description} className="interactive-rebase-btn interactive-rebase-btn-reset"
                    disabled={isExecuting || (needsPreviousCommit(value) && selected.size < 2)}
                    onClick={() => setItems(previous => applyRebaseAction(previous, selected, value))}>
                    {label}
                  </button>
                ))}
                <button className="interactive-rebase-btn" onClick={() => setSelected(new Set())}>Clear</button>
              </div>
            )}
          </div>

          {isLoading ? (
            <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-secondary)' }}>
              <span>Loading commits for rebase...</span>
            </div>
          ) : error ? (
            <div style={{ color: '#f85149', padding: '16px', background: 'rgba(248, 81, 73, 0.1)', borderRadius: '6px' }}>
              Failed to load commits: {error}
            </div>
          ) : items.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-secondary)' }}>
              No commits to rebase between {displayTarget} and {currentBranch ?? 'HEAD'}.
            </div>
          ) : (
            <div className="interactive-rebase-list">
              {items.map((item, index) => {
                const isFirst = index === 0;
                const isLast = index === items.length - 1;
                const isMeld = needsPreviousCommit(item.action);

                return (
                  <div
                    key={item.hash}
                    data-selected={selected.has(item.hash)}
                    onClick={event => {
                      if ((event.ctrlKey || event.metaKey) && !(event.target as HTMLElement).closest('button,input,select')) {
                        toggle(item.hash);
                      }
                    }}
                    className={`interactive-rebase-row ${item.action}`}
                  >
                    <input type="checkbox" aria-label={'Select ' + item.shortHash}
                      checked={selected.has(item.hash)} onChange={() => toggle(item.hash)} />
                    <div className="interactive-rebase-order-controls">
                      <button
                        className="interactive-rebase-order-btn"
                        disabled={isFirst}
                        onClick={() => move(index, -1)}
                        title="Move commit earlier in sequence"
                      >
                        ▲
                      </button>
                      <button
                        className="interactive-rebase-order-btn"
                        disabled={isLast}
                        onClick={() => move(index, 1)}
                        title="Move commit later in sequence"
                      >
                        ▼
                      </button>
                    </div>

                    <select
                      className={`interactive-rebase-action-select ${item.action}`}
                      value={item.action}
                      onChange={(e) => handleActionChange(index, e.target.value as RebaseAction)}
                    >
                      {ACTION_OPTIONS.map((opt) => (
                        <option
                          key={opt.value}
                          value={opt.value}
                          disabled={(firstRetained < 0 || index <= firstRetained) && needsPreviousCommit(opt.value)}
                        >
                          {opt.label} — {opt.description}
                        </option>
                      ))}
                    </select>

                    <span className="interactive-rebase-commit-hash">
                      {item.shortHash}
                    </span>

                    <div className="interactive-rebase-commit-content">
                      {isMeld && (
                        <span className="interactive-rebase-meld-indicator">↳</span>
                      )}

                      {item.action === 'reword' ? (
                        <input
                          type="text"
                          className="interactive-rebase-reword-input"
                          value={item.newMessage ?? item.subject}
                          onChange={(e) => handleMessageChange(index, e.target.value)}
                          placeholder="Enter new commit message..."
                        />
                      ) : (
                        <span className="interactive-rebase-commit-subject" title={item.subject}>
                          {item.subject}
                        </span>
                      )}

                      <div className="interactive-rebase-commit-meta">
                        <span>{item.author}</span>
                        <span>•</span>
                        <span>{getTimeAgo(item.timestamp)}</span>
                      </div>
                    </div>

                    <button
                      className="interactive-rebase-drop-btn"
                      onClick={() => handleActionChange(index, item.action === 'drop' ? 'pick' : 'drop')}
                      title={item.action === 'drop' ? 'Restore commit' : 'Drop commit'}
                    >
                      {item.action === 'drop' ? '↺' : '✕'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {executeError && (
            <div style={{ color: '#f85149', padding: '12px 16px', background: 'rgba(248, 81, 73, 0.1)', borderRadius: '6px', fontSize: '12px', marginTop: '8px' }}>
              <strong>Rebase failed:</strong> {executeError}
            </div>
          )}

          {items.length > 0 && (
            <div className="interactive-rebase-options">
              <label className="interactive-rebase-option-label">
                <input
                  type="checkbox"
                  checked={autostash}
                  onChange={(e) => setAutostash(e.target.checked)}
                />
                <span><strong>Autostash (--autostash)</strong>: Automatically stash uncommitted changes before rebase and restore them after</span>
              </label>

              <label className="interactive-rebase-option-label">
                <input
                  type="checkbox"
                  checked={rebaseMerges}
                  onChange={(e) => setRebaseMerges(e.target.checked)}
                />
                <span><strong>Preserve merges (--rebase-merges)</strong>: Recreate merge commits instead of flattening them</span>
              </label>
            </div>
          )}

          {items.length > 0 && (
            <div>
              <button
                className="interactive-rebase-preview-toggle"
                onClick={() => setShowTodoPreview((p) => !p)}
              >
                <span>{showTodoPreview ? '▼' : '▶'}</span>
                <span>{showTodoPreview ? 'Hide' : 'Show'} git-rebase-todo preview ({items.length} commits)</span>
              </button>

              {showTodoPreview && (
                <div className="interactive-rebase-todo-preview">
                  {todoPreviewText}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="interactive-rebase-footer">
          <button
            className="interactive-rebase-btn interactive-rebase-btn-reset"
            onClick={handleReset}
            disabled={items.length === 0}
          >
            Reset Sequence
          </button>

          <div className="interactive-rebase-footer-right">
            <button
              className="interactive-rebase-btn interactive-rebase-btn-cancel"
              onClick={onCancel}
            >
              Cancel
            </button>
            <button
              className="interactive-rebase-btn interactive-rebase-btn-start"
              disabled={!isValid || isLoading || isExecuting}
              onClick={handleStartRebase}
              title={
                !isValid
                  ? 'Cannot drop all commits'
                  : isExecuting
                    ? 'Rebase in progress...'
                    : `Start interactive rebase of ${items.length} commit${items.length !== 1 ? 's' : ''}`
              }
            >
              {isExecuting ? 'Rebasing...' : 'Start Interactive Rebase'}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}

export const InteractiveRebaseModal = React.memo(InteractiveRebaseModalComponent);

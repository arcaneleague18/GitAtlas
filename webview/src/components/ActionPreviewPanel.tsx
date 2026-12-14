/**
 * ActionPreviewPanel — Confirmation overlay for Git actions.
 *
 * Shows before execution:
 * - Action name + icon
 * - Mergeability status (for merge/rebase actions)
 * - Plain-English description of what will happen
 * - Graph impact summary (textual before → after)
 * - Warning for dangerous actions
 * - Proceed / Cancel buttons
 */

import React, { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import type { ValidAction, EdgeKind, NodeDetails, PushStatusResult } from '../types';

interface ActionPreviewPanelProps {
  action: ValidAction;
  nodeDetails: NodeDetails;
  headHash: string;
  currentBranch: string | null;
  mergeability?: {
    canMerge: boolean;
    status: 'clean' | 'conflicts' | 'up-to-date' | 'fast-forward' | 'error';
    conflictFiles: string[];
    aheadBehind: { ahead: number; behind: number };
    message: string;
  } | null;
  isCheckingMerge?: boolean;
  pushStatus?: PushStatusResult | null;
  isCheckingPush?: boolean;
  onProceed: (extraArgs?: Record<string, any>) => void;
  onCancel: () => void;
  onSwitchToInteractive?: () => void;
  existingBranches?: string[];
}

const ACTION_ICONS: Record<string, string> = {
  switch: '↗',
  branch: '⎇',
  tag: '🏷',
  merge: '⤵',
  rebase: '⤴',
  'rebase-interactive': '⚙',
  'cherry-pick': '🍒',
  reset: '⟲',
  'reset-soft': '⟲',
  'reset-mixed': '⟲',
  revert: '↩',
  push: '↑',
  pull: '↓',
  fetch: '↓',
  commit: '✓',
  'delete-branch': '✕',
  'create-tag': '🏷',
  'push-tag': '↑',
  'delete-tag': '✕',
  'delete-remote-tag': '✕',
  stash: '📦',
  'apply-stash': '📤',
  'pop-stash': '📤',
  'reword': '✏️',
  'rebase-continue': '►',
  'rebase-skip': '»',
  'rebase-abort': '✕',
  'create-tracking-branch': '⎇',
};

function ActionPreviewPanelComponent({
  action,
  nodeDetails,
  headHash,
  currentBranch,
  mergeability,
  isCheckingMerge,
  pushStatus,
  isCheckingPush,
  onProceed,
  onCancel,
  onSwitchToInteractive,
  existingBranches = [],
}: ActionPreviewPanelProps) {
  const icon = ACTION_ICONS[action.kind] ?? '⚡';
  const shortHead = headHash?.substring(0, 7) ?? '???';
  const targetShort = nodeDetails.hash?.substring(0, 7) ?? nodeDetails.label;
  const isMergeAction = action.kind === 'merge' || action.kind === 'rebase';
  const isMergeOnly = action.kind === 'merge';
  const isRebaseOnly = action.kind === 'rebase';
  const isPushAction = action.kind === 'push';
  const isCommitAction = action.kind === 'commit';
  const isPushOrCommit = isPushAction || isCommitAction;
  const isTrackingBranchAction = action.kind === 'create-tracking-branch';
  const isCreateTagAction = action.kind === 'create-tag';
  const isPushTagAction = action.kind === 'push-tag';
  const isDeleteTagAction = action.kind === 'delete-tag';
  const isDeleteRemoteTagAction = action.kind === 'delete-remote-tag';
  const pushMode = (action as any).args?.pushMode ?? 'normal';
  const [allowDivergeCommit, setAllowDivergeCommit] = useState(false);

  // Merge strategy state
  const [mergeStrategy, setMergeStrategy] = useState<'ff' | 'no-ff' | 'ff-only' | 'squash'>('ff');
  const [mergeMessage, setMergeMessage] = useState('');

  // Rebase options state
  const [autostash, setAutostash] = useState(true);
  const [rebaseMerges, setRebaseMerges] = useState(false);

  // Tracking branch state
  const defaultTrackingBranchName = useMemo(() => {
    return nodeDetails.label.replace(/^[^/]+\//, '');
  }, [nodeDetails.label]);
  const [trackingBranchName, setTrackingBranchName] = useState(defaultTrackingBranchName);
  const [switchAfterCreate, setSwitchAfterCreate] = useState(true);

  // Tag states
  const tagsOnCommit: string[] = useMemo(() => {
    const list = (action as any).args?.tags || (nodeDetails.tags as string[]) || [];
    return Array.from(new Set(list));
  }, [action, nodeDetails.tags]);

  const [tagName, setTagName] = useState('');
  const [tagMessage, setTagMessage] = useState('');

  const [selectedPushTag, setSelectedPushTag] = useState<string>(
    (action as any).args?.defaultTag || tagsOnCommit[0] || ''
  );
  const [pushAllTags, setPushAllTags] = useState(false);
  const pushTagRemote = (action as any).args?.remote || 'origin';

  const [selectedDeleteTag, setSelectedDeleteTag] = useState<string>(
    (action as any).args?.defaultTag || (action as any).args?.tagName || tagsOnCommit[0] || ''
  );

  const [selectedRemoteDeleteTag, setSelectedRemoteDeleteTag] = useState<string>(
    (action as any).args?.defaultTag || (action as any).args?.tagName || tagsOnCommit[0] || ''
  );
  const deleteTagRemote = (action as any).args?.remote || 'origin';

  const isBranchNameTaken = useMemo(() => {
    if (!isTrackingBranchAction) return false;
    const trimmed = trackingBranchName.trim();
    return existingBranches.includes(trimmed);
  }, [isTrackingBranchAction, existingBranches, trackingBranchName]);

  const isTrackingBranchInvalid = isTrackingBranchAction && (!trackingBranchName.trim() || isBranchNameTaken);

  const isTagInvalid =
    (isCreateTagAction && !tagName.trim()) ||
    (isPushTagAction && !pushAllTags && !selectedPushTag.trim()) ||
    (isDeleteTagAction && !selectedDeleteTag.trim()) ||
    (isDeleteRemoteTagAction && !selectedRemoteDeleteTag.trim());

  // For merge conflicts, we allow proceeding (the merge will be attempted and
  // conflicts will land in the working tree for resolution). We only block
  // when the status is 'up-to-date' or 'error', not 'conflicts'.
  const mergeHasConflicts = isMergeOnly && mergeability?.status === 'conflicts';
  const isProceedDisabled = !!(
    (isMergeAction && (isCheckingMerge || (mergeability && !mergeability.canMerge && !mergeHasConflicts))) ||
    (isPushAction && (isCheckingPush || (pushStatus && pushStatus.isRemoteUpdated && pushMode !== 'force' && pushMode !== 'force-with-lease'))) ||
    (isCommitAction && (isCheckingPush || (pushStatus && pushStatus.isRemoteUpdated && !allowDivergeCommit))) ||
    isTrackingBranchInvalid ||
    isTagInvalid
  );

  const graphImpact = useMemo(
    () =>
      getGraphImpact(
        action.kind,
        nodeDetails,
        shortHead,
        currentBranch,
        targetShort,
        trackingBranchName.trim(),
        switchAfterCreate,
        {
          squash: mergeStrategy === 'squash',
          tagName: tagName.trim(),
          pushTag: pushAllTags ? 'all' : selectedPushTag.trim(),
          pushRemote: pushTagRemote,
          deleteTag: selectedDeleteTag.trim(),
          deleteRemoteTag: selectedRemoteDeleteTag.trim(),
          deleteRemote: deleteTagRemote,
          isNewBranch: pushStatus?.status === 'new-branch' || !pushStatus?.remoteBranch,
        }
      ),
    [
      action.kind,
      nodeDetails,
      shortHead,
      currentBranch,
      targetShort,
      mergeStrategy,
      trackingBranchName,
      switchAfterCreate,
      tagName,
      pushAllTags,
      selectedPushTag,
      pushTagRemote,
      selectedDeleteTag,
      selectedRemoteDeleteTag,
      deleteTagRemote,
      pushStatus,
    ]
  );

  return (
    <motion.div
      className="action-preview-backdrop"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={onCancel}
    >
      <motion.div
        className="action-preview-overlay"
        initial={{ opacity: 0, scale: 0.95, y: 10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 10 }}
        transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
      >
      {/* Header */}
      <div className="action-preview-header">
        <span className="action-preview-icon">{icon}</span>
        <span className="action-preview-title">{action.label}</span>
      </div>

      {/* Mergeability Banner */}
      {isMergeAction && (
        <div className={`mergeability-banner ${
          isCheckingMerge ? 'checking' :
          !mergeability ? 'checking' :
          mergeability.canMerge ? 'mergeable' : 'conflict'
        }`}>
          {isCheckingMerge || !mergeability ? (
            <>
              <span className="mergeability-spinner" />
              <span className="mergeability-text">Checking mergeability…</span>
            </>
          ) : (
            <>
              <span className="mergeability-icon">
                {mergeability.canMerge ? '✓' : '✕'}
              </span>
              <span className="mergeability-text">{mergeability.message}</span>
            </>
          )}
        </div>
      )}

      {/* Conflict file list */}
      {isMergeAction && mergeability && !mergeability.canMerge && mergeability.conflictFiles.length > 0 && (
        <div className="mergeability-conflicts">
          <div className="mergeability-conflicts-title">Conflicting files:</div>
          {mergeability.conflictFiles.map((f, i) => (
            <div key={i} className="mergeability-conflict-file">
              <span className="mergeability-conflict-icon">⚠</span>
              <span>{f}</span>
            </div>
          ))}
        </div>
      )}

      {/* Remote Status Banner (for Push and Commit actions) */}
      {isPushOrCommit && (
        <div className={`mergeability-banner ${
          isCheckingPush ? 'checking' :
          !pushStatus ? 'checking' :
          pushStatus.isRemoteUpdated ? 'conflict' :
          pushStatus.status === 'unreachable' || pushStatus.status === 'no-remote' || pushStatus.status === 'error' ? 'checking' :
          'mergeable'
        }`}>
          {isCheckingPush || !pushStatus ? (
            <>
              <span className="mergeability-spinner" />
              <span className="mergeability-text">Checking remote repository…</span>
            </>
          ) : (
            <>
              <span className="mergeability-icon">
                {pushStatus.isRemoteUpdated ? '✕' :
                 pushStatus.status === 'unreachable' || pushStatus.status === 'no-remote' || pushStatus.status === 'error' ? 'ℹ' :
                 '✓'}
              </span>
              <span className="mergeability-text">
                {isCommitAction && pushStatus.isRemoteUpdated
                  ? `Remote repository has new changes (${pushStatus.aheadBehind.behind} commit${pushStatus.aheadBehind.behind !== 1 ? 's' : ''} behind). Committing now will diverge from remote.`
                  : pushStatus.message}
              </span>
            </>
          )}
        </div>
      )}

      {/* Conflict file list */}
      {isPushOrCommit && pushStatus && pushStatus.hasConflicts && pushStatus.conflictFiles.length > 0 && (
        <div className="mergeability-conflicts">
          <div className="mergeability-conflicts-title">Conflicting files with remote:</div>
          {pushStatus.conflictFiles.map((f, i) => (
            <div key={i} className="mergeability-conflict-file">
              <span className="mergeability-conflict-icon">!</span>
              <span>{f}</span>
            </div>
          ))}
        </div>
      )}

      {/* Allow Diverge Checkbox for Commit action */}
      {isCommitAction && pushStatus && pushStatus.isRemoteUpdated && (
        <div style={{
          padding: '8px 16px',
          background: 'rgba(239, 68, 68, 0.08)',
          borderBottom: '1px solid var(--border-muted)',
          fontSize: '11px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
        }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', cursor: 'pointer', userSelect: 'none', color: 'var(--text-primary)' }}>
            <input
              type="checkbox"
              checked={allowDivergeCommit}
              onChange={(e) => setAllowDivergeCommit(e.target.checked)}
              style={{ cursor: 'pointer' }}
            />
            <span>Commit anyway (allow branch to diverge from remote)</span>
          </label>
        </div>
      )}

      {/* Description */}
      <div className="action-preview-section">
        <div className="action-preview-section-label">What this does</div>
        <div className="action-preview-description">
          {isCommitAction && (action as any).args?.message
            ? `Commit ${(action as any).args.stagedCount ? `${(action as any).args.stagedCount} ` : ''}staged file${(action as any).args.stagedCount !== 1 ? 's' : ''} with message: "${(action as any).args.message}"`
            : isCreateTagAction
            ? `Create a new Git tag at commit ${targetShort}`
            : isPushTagAction
            ? `Push Git tag "${pushAllTags ? tagsOnCommit.join(', ') : (selectedPushTag || tagsOnCommit[0] || '')}" onto remote (${pushTagRemote})`
            : isDeleteTagAction
            ? `Delete local Git tag "${selectedDeleteTag || tagsOnCommit[0] || ''}"`
            : isDeleteRemoteTagAction
            ? `Delete Git tag "${selectedRemoteDeleteTag || tagsOnCommit[0] || ''}" from remote repository (${deleteTagRemote})`
            : action.description}
        </div>
      </div>

      {/* Graph Impact */}
      <div className="action-preview-section">
        <div className="action-preview-section-label">Graph Impact</div>
        <div className="action-preview-impact">
          {graphImpact.map((line, i) => (
            <div key={i} className="action-preview-impact-line">
              <span className="action-preview-impact-icon">{line.icon}</span>
              <span>{line.text}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Git Commands */}
      <div className="action-preview-section">
        <div className="action-preview-section-label">Commands</div>
        <div className="action-preview-commands">
          {getGitCommands(
            action.kind,
            nodeDetails,
            currentBranch,
            headHash,
            isMergeOnly ? mergeStrategy : undefined,
            (action as any).args?.pushMode,
            isMergeOnly ? mergeMessage : undefined,
            isRebaseOnly
              ? { autostash, rebaseMerges, ...(action as any).args }
              : isTrackingBranchAction
              ? { branchName: trackingBranchName.trim(), switch: switchAfterCreate }
              : isCreateTagAction
              ? { tagName: tagName.trim(), tagMessage: tagMessage.trim() }
              : isPushTagAction
              ? { tagName: selectedPushTag.trim(), remote: pushTagRemote, allTags: pushAllTags ? tagsOnCommit : undefined }
              : isDeleteTagAction
              ? { tagName: selectedDeleteTag.trim() }
              : isDeleteRemoteTagAction
              ? { tagName: selectedRemoteDeleteTag.trim(), remote: deleteTagRemote }
              : isPushAction
              ? {
                  branch: (nodeDetails.kind === 'branch' ? nodeDetails.label : currentBranch) || currentBranch,
                  setUpstream: pushStatus?.status === 'new-branch' || !pushStatus?.remoteBranch,
                  remote: pushStatus?.remoteBranch ? pushStatus.remoteBranch.split('/')[0] : 'origin',
                  ...(action as any).args,
                }
              : (action as any).args
          ).map((cmd, i) => (
            <div key={i} className="action-preview-command-line">
              <span className="action-preview-command-prompt">$</span>
              <code>{cmd}</code>
            </div>
          ))}
        </div>
      </div>

      {/* Danger Warning */}
      {action.isDangerous && (
        <div className="action-preview-warning">
          <span className="action-preview-warning-icon">⚠</span>
          <span>This action is destructive and cannot be easily undone.</span>
        </div>
      )}

      {/* Rebase Options */}
      {isRebaseOnly && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Rebase Options</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '12px', userSelect: 'none', color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={autostash}
                onChange={(e) => setAutostash(e.target.checked)}
                style={{ marginTop: '2px', cursor: 'pointer' }}
              />
              <span><strong>Autostash (--autostash)</strong>: Automatically stash local changes before rebasing and pop after</span>
            </label>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', cursor: 'pointer', fontSize: '12px', userSelect: 'none', color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={rebaseMerges}
                onChange={(e) => setRebaseMerges(e.target.checked)}
                style={{ marginTop: '2px', cursor: 'pointer' }}
              />
              <span><strong>Preserve merges (--rebase-merges)</strong>: Recreate merge commits instead of flattening them</span>
            </label>
            {onSwitchToInteractive && (
              <div style={{
                marginTop: '6px',
                paddingTop: '8px',
                borderTop: '1px solid var(--border-muted)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
              }}>
                <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  Need to reorder, squash, or edit individual commits?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onCancel();
                    onSwitchToInteractive();
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    fontSize: '11px',
                    fontWeight: 500,
                    background: 'rgba(59, 130, 246, 0.15)',
                    border: '1px solid rgba(59, 130, 246, 0.35)',
                    color: '#60a5fa',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                  }}
                >
                  <span>⚙</span>
                  <span>Interactive Rebase...</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Merge Strategy Selector */}
      {isMergeOnly && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Merge Strategy</div>
          <div className="merge-strategy-options">
            <label className={`merge-strategy-option ${mergeStrategy === 'ff' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="mergeStrategy"
                value="ff"
                checked={mergeStrategy === 'ff'}
                onChange={() => setMergeStrategy('ff')}
              />
              <div className="merge-strategy-content">
                <span className="merge-strategy-name">Fast-forward</span>
                <span className="merge-strategy-desc">Move branch pointer forward when possible, otherwise create merge commit</span>
              </div>
            </label>
            <label className={`merge-strategy-option ${mergeStrategy === 'no-ff' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="mergeStrategy"
                value="no-ff"
                checked={mergeStrategy === 'no-ff'}
                onChange={() => setMergeStrategy('no-ff')}
              />
              <div className="merge-strategy-content">
                <span className="merge-strategy-name">No fast-forward</span>
                <span className="merge-strategy-desc">Always create a merge commit, even if fast-forward is possible</span>
              </div>
            </label>
            <label className={`merge-strategy-option ${mergeStrategy === 'ff-only' ? 'selected' : ''}`}>
              <input
                type="radio"
                name="mergeStrategy"
                value="ff-only"
                checked={mergeStrategy === 'ff-only'}
                onChange={() => setMergeStrategy('ff-only')}
              />
              <div className="merge-strategy-content">
                <span className="merge-strategy-name">Fast-forward only</span>
                <span className="merge-strategy-desc">Merge only if fast-forward is possible, fail otherwise</span>
              </div>
            </label>
            <label className={`merge-strategy-option ${mergeStrategy === 'squash' ? 'selected' : ''}`}>
              <input type="radio" name="mergeStrategy" value="squash"
                checked={mergeStrategy === 'squash'} onChange={() => setMergeStrategy('squash')} />
              <div className="merge-strategy-content">
                <span className="merge-strategy-name">Squash merge</span>
                <span className="merge-strategy-desc">Combine changes into one commit. Commit or stash tracked changes first.</span>
              </div>
            </label>
          </div>
          {mergeStrategy !== 'ff-only' && (
            <div className="merge-message-input-container" style={{ marginTop: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div className="action-preview-section-label" style={{ margin: 0 }}>Custom Merge Message (optional)</div>
              <textarea
                className="inspector-message-editor"
                placeholder={mergeStrategy === 'squash' ? 'Squash merge ' + targetShort : 'Leave blank for default Git merge message...'}
                value={mergeMessage}
                onChange={(e) => setMergeMessage(e.target.value)}
              />
            </div>
          )}
        </div>
      )}

      {/* Tracking Branch Options */}
      {isTrackingBranchAction && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Local Branch Settings</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                New Local Branch Name:
              </label>
              <input
                type="text"
                value={trackingBranchName}
                onChange={(e) => setTrackingBranchName(e.target.value)}
                placeholder="Enter branch name..."
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-input, rgba(255, 255, 255, 0.06))',
                  border: isBranchNameTaken
                    ? '1px solid #ef4444'
                    : '1px solid var(--border-muted, rgba(255, 255, 255, 0.15))',
                  borderRadius: '4px',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  fontFamily: 'var(--font-mono, monospace)',
                  outline: 'none',
                }}
              />
              {isBranchNameTaken && (
                <span style={{ fontSize: '11px', color: '#f87171' }}>
                  A local branch named "{trackingBranchName.trim()}" already exists. Please choose a different name.
                </span>
              )}
            </div>

            <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '12px', userSelect: 'none', color: 'var(--text-primary)' }}>
              <input
                type="checkbox"
                checked={switchAfterCreate}
                onChange={(e) => setSwitchAfterCreate(e.target.checked)}
                style={{ cursor: 'pointer' }}
              />
              <span><strong>Switch to branch</strong> after creation</span>
            </label>
          </div>
        </div>
      )}

      {/* Create Tag Options */}
      {isCreateTagAction && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Tag Settings</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                Tag Name: <span style={{ color: '#f87171' }}>*</span>
              </label>
              <input
                type="text"
                value={tagName}
                onChange={(e) => setTagName(e.target.value)}
                placeholder="e.g. v1.0.0"
                autoFocus
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  outline: 'none',
                }}
              />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                Tag Message (optional, creates annotated tag):
              </label>
              <input
                type="text"
                value={tagMessage}
                onChange={(e) => setTagMessage(e.target.value)}
                placeholder="e.g. Release v1.0.0"
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  outline: 'none',
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Push Tag Options */}
      {isPushTagAction && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Push Tag Settings</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {tagsOnCommit.length > 1 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
                  Select Tag to Push:
                </label>
                <select
                  value={pushAllTags ? '__all__' : selectedPushTag}
                  onChange={(e) => {
                    if (e.target.value === '__all__') {
                      setPushAllTags(true);
                    } else {
                      setPushAllTags(false);
                      setSelectedPushTag(e.target.value);
                    }
                  }}
                  style={{
                    padding: '6px 10px',
                    background: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                    outline: 'none',
                  }}
                >
                  {tagsOnCommit.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  <option value="__all__">Push all tags ({tagsOnCommit.join(', ')})</option>
                </select>
              </div>
            ) : tagsOnCommit.length === 1 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Tag to Push:</span>
                <span
                  style={{
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    background: 'var(--bg-tertiary)',
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  🏷 {tagsOnCommit[0]}
                </span>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>Tag Name to Push:</label>
                <input
                  type="text"
                  value={selectedPushTag}
                  onChange={(e) => setSelectedPushTag(e.target.value)}
                  placeholder="v1.0.0"
                  style={{
                    padding: '6px 10px',
                    background: 'var(--bg-tertiary)',
                    border: '1px solid var(--border-default)',
                    borderRadius: 'var(--radius-sm)',
                    color: 'var(--text-primary)',
                    fontSize: '12px',
                    outline: 'none',
                  }}
                />
              </div>
            )}
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Remote:</span>
              <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{pushTagRemote}</span>
            </div>
          </div>
        </div>
      )}

      {/* Delete Tag Options */}
      {isDeleteTagAction && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Select Tag to Delete</div>
          {tagsOnCommit.length > 1 ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <select
                value={selectedDeleteTag}
                onChange={(e) => setSelectedDeleteTag(e.target.value)}
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  outline: 'none',
                }}
              >
                {tagsOnCommit.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          ) : tagsOnCommit.length === 1 ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
              <span style={{ color: 'var(--text-secondary)' }}>Local Tag:</span>
              <span
                style={{
                  fontWeight: 600,
                  color: 'var(--text-danger)',
                  background: 'rgba(248, 81, 73, 0.1)',
                  padding: '2px 8px',
                  borderRadius: 'var(--radius-sm)',
                  border: '1px solid rgba(248, 81, 73, 0.2)',
                }}
              >
                🏷 {tagsOnCommit[0]}
              </span>
            </div>
          ) : (
            <input
              type="text"
              value={selectedDeleteTag}
              onChange={(e) => setSelectedDeleteTag(e.target.value)}
              placeholder="Tag name to delete"
              style={{
                padding: '6px 10px',
                background: 'var(--bg-tertiary)',
                border: '1px solid var(--border-default)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--text-primary)',
                fontSize: '12px',
                outline: 'none',
              }}
            />
          )}
        </div>
      )}

      {/* Delete Remote Tag Options */}
      {isDeleteRemoteTagAction && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Select Remote Tag to Delete</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {tagsOnCommit.length > 1 ? (
              <select
                value={selectedRemoteDeleteTag}
                onChange={(e) => setSelectedRemoteDeleteTag(e.target.value)}
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  outline: 'none',
                }}
              >
                {tagsOnCommit.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            ) : tagsOnCommit.length === 1 ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '12px' }}>
                <span style={{ color: 'var(--text-secondary)' }}>Remote Tag:</span>
                <span
                  style={{
                    fontWeight: 600,
                    color: 'var(--text-danger)',
                    background: 'rgba(248, 81, 73, 0.1)',
                    padding: '2px 8px',
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid rgba(248, 81, 73, 0.2)',
                  }}
                >
                  🏷 {tagsOnCommit[0]}
                </span>
                <span style={{ color: 'var(--text-secondary)' }}>from {deleteTagRemote}</span>
              </div>
            ) : (
              <input
                type="text"
                value={selectedRemoteDeleteTag}
                onChange={(e) => setSelectedRemoteDeleteTag(e.target.value)}
                placeholder="Remote tag name to delete"
                style={{
                  padding: '6px 10px',
                  background: 'var(--bg-tertiary)',
                  border: '1px solid var(--border-default)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--text-primary)',
                  fontSize: '12px',
                  outline: 'none',
                }}
              />
            )}
          </div>
        </div>
      )}

      {/* Buttons */}
      <div className="action-preview-buttons">
        <button
          className="action-preview-btn action-preview-btn-cancel"
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          className={`action-preview-btn action-preview-btn-proceed ${
            action.isDangerous || isDeleteTagAction || isDeleteRemoteTagAction || (isCommitAction && pushStatus?.isRemoteUpdated) || mergeHasConflicts ? 'danger' : ''
          } ${isProceedDisabled ? 'disabled' : ''}`}
          onClick={() => {
            if (!isProceedDisabled) {
              onProceed(
                isMergeOnly
                  ? { mergeStrategy, mergeMessage }
                  : isRebaseOnly
                  ? { autostash, rebaseMerges }
                  : isTrackingBranchAction
                  ? { branchName: trackingBranchName.trim(), switch: switchAfterCreate }
                  : isCreateTagAction
                  ? { tagName: tagName.trim(), tagMessage: tagMessage.trim() || undefined }
                  : isPushTagAction
                  ? {
                      tagName: pushAllTags ? tagsOnCommit.join(', ') : selectedPushTag.trim(),
                      remote: pushTagRemote,
                      allTags: pushAllTags ? tagsOnCommit : undefined,
                    }
                  : isDeleteTagAction
                  ? { tagName: selectedDeleteTag.trim() }
                  : isDeleteRemoteTagAction
                  ? { tagName: selectedRemoteDeleteTag.trim(), remote: deleteTagRemote }
                  : isPushAction
                  ? {
                      branch: (nodeDetails.kind === 'branch' ? nodeDetails.label : currentBranch) || currentBranch,
                      setUpstream: pushStatus?.status === 'new-branch' || !pushStatus?.remoteBranch,
                      pushMode,
                    }
                  : undefined
              );
            }
          }}
          disabled={isProceedDisabled}
          aria-disabled={isProceedDisabled}
          title={
            isMergeAction && isCheckingMerge ? 'Checking mergeability...' :
            mergeHasConflicts ? 'Merge will produce conflicts. Click to merge and open conflict resolution editor.' :
            isMergeAction && mergeability && !mergeability.canMerge ? 'Cannot merge' :
            isPushAction && isCheckingPush ? 'Checking remote repository...' :
            isPushAction && pushStatus && pushStatus.isRemoteUpdated && pushMode !== 'force' && pushMode !== 'force-with-lease' ? 'Cannot push: remote has new changes. Pull or rebase first.' :
            isCommitAction && isCheckingPush ? 'Checking remote repository...' :
            isCommitAction && pushStatus && pushStatus.isRemoteUpdated && !allowDivergeCommit ? 'Remote has new changes. Pull or rebase first, or check "Commit anyway".' :
            isTrackingBranchAction && !trackingBranchName.trim() ? 'Branch name cannot be empty' :
            isTrackingBranchAction && isBranchNameTaken ? 'A local branch with this name already exists' :
            isCreateTagAction && !tagName.trim() ? 'Tag name cannot be empty' :
            isPushTagAction && !pushAllTags && !selectedPushTag.trim() ? 'Please select or enter a tag to push' :
            isDeleteTagAction && !selectedDeleteTag.trim() ? 'Please select a tag to delete' :
            isDeleteRemoteTagAction && !selectedRemoteDeleteTag.trim() ? 'Please select a tag to delete from remote' :
            undefined
          }
        >
          {isCommitAction
            ? pushStatus?.isRemoteUpdated
              ? 'Commit Anyway'
              : 'Commit'
            : isTrackingBranchAction
            ? (switchAfterCreate ? 'Create & Switch' : 'Create Branch')
            : isCreateTagAction
            ? 'Create Tag'
            : isPushTagAction
            ? (pushAllTags ? 'Push All Tags' : 'Push Tag')
            : isDeleteTagAction
            ? 'Delete Tag'
            : isDeleteRemoteTagAction
            ? 'Delete Remote Tag'
            : mergeHasConflicts
            ? 'Resolve Conflicts'
            : 'Proceed'}
        </button>
      </div>
      </motion.div>
    </motion.div>
  );
}

interface ImpactLine {
  icon: string;
  text: string;
}

function getGraphImpact(
  kind: EdgeKind,
  details: NodeDetails,
  shortHead: string,
  currentBranch: string | null,
  targetShort: string,
  extraName?: string,
  shouldSwitch?: boolean,
  tagOptions?: {
    squash?: boolean;
    tagName?: string;
    pushTag?: string;
    pushRemote?: string;
    deleteTag?: string;
    deleteRemoteTag?: string;
    deleteRemote?: string;
    isNewBranch?: boolean;
  }
): ImpactLine[] {
  const branchDisplay = currentBranch ?? `detached at ${shortHead}`;

  switch (kind) {
    case 'create-tracking-branch': {
      const name = extraName || details.label.replace(/^[^/]+\//, '');
      return [
        { icon: '⎇', text: `A new local branch "${name}" will be created tracking ${details.label}` },
        { icon: '●', text: `Upstream will be set to ${details.label} for push/pull synchronization` },
        { icon: shouldSwitch ? '→' : '●', text: shouldSwitch ? `HEAD will switch to "${name}"` : `Current branch (${branchDisplay}) remains checked out` },
      ];
    }
    case 'switch':
      return [
        { icon: '→', text: `HEAD will move from ${branchDisplay} to ${details.label}` },
        { icon: '📂', text: 'Working directory files will be updated to match' },
      ];

    case 'branch':
      return [
        { icon: '⎇', text: `A new branch will be created at commit ${targetShort}` },
        { icon: '●', text: 'No changes to your current working directory' },
      ];

    case 'merge':
      return [
        { icon: '⤵', text: `${details.label} will be merged into ${branchDisplay}` },
        { icon: '●', text: tagOptions?.squash ? 'One single-parent commit will be created. The source branch stays unchanged.' : 'Git will fast-forward or create a merge commit according to the strategy.' },
        { icon: '📂', text: 'Working directory may have conflicts to resolve' },
      ];

    case 'rebase':
      return [
        { icon: '⤴', text: `Current branch will be replayed on top of ${details.label}` },
        { icon: '●', text: 'Commit hashes will change (history rewrite)' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'rebase-interactive':
      return [
        { icon: '⚙', text: `Interactive rebase session replaying commits onto ${details.label}` },
        { icon: '●', text: 'You can reorder, squash, edit, reword, or drop individual commits' },
        { icon: '⚠', text: 'Commit hashes will change (history rewrite)' },
      ];

    case 'cherry-pick':
      return [
        { icon: '🍒', text: `Commit ${targetShort} will be copied onto ${branchDisplay}` },
        { icon: '●', text: 'A new commit with the same changes will be created' },
      ];

    case 'revert':
      return [
        { icon: '↩', text: `Changes from ${targetShort} will be undone` },
        { icon: '●', text: 'A new revert commit will be created on the current branch' },
      ];

    case 'reset':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '🗑', text: 'All commits after this point become unreachable' },
        { icon: '⚠', text: 'Working directory changes will be LOST (hard reset)' },
      ];

    case 'reset-soft':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '📋', text: 'All changes will remain staged (ready to commit)' },
      ];

    case 'reset-mixed':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '📂', text: 'All changes will be unstaged but preserved in working directory' },
      ];

    case 'delete-branch':
      return [
        { icon: '✕', text: `Branch ${details.label} will be deleted` },
        { icon: '●', text: 'Commits unique to this branch may become unreachable' },
      ];

    case 'create-tag': {
      const name = tagOptions?.tagName ? ` "${tagOptions.tagName}"` : '';
      return [
        { icon: '🏷', text: `Tag${name} will be created at commit ${targetShort}` },
        { icon: '●', text: 'Tags are permanent markers in the history' },
      ];
    }

    case 'push-tag': {
      const tagText = tagOptions?.pushTag === 'all' ? 'All tags on this commit' : `Tag "${tagOptions?.pushTag || '<tag>'}"`;
      const remote = tagOptions?.pushRemote || 'origin';
      return [
        { icon: '↑', text: `${tagText} will be pushed to remote (${remote})` },
        { icon: '☁', text: 'Remote repository will be updated with the tag' },
      ];
    }

    case 'delete-tag': {
      const tagText = tagOptions?.deleteTag ? ` "${tagOptions.deleteTag}"` : '';
      return [
        { icon: '✕', text: `Local tag${tagText} will be deleted` },
        { icon: '●', text: 'Commits in history remain unaffected' },
      ];
    }

    case 'delete-remote-tag': {
      const tagText = tagOptions?.deleteRemoteTag ? ` "${tagOptions.deleteRemoteTag}"` : '';
      const remote = tagOptions?.deleteRemote || 'origin';
      return [
        { icon: '✕', text: `Tag${tagText} will be deleted from remote (${remote})` },
        { icon: '☁', text: 'Remote repository will no longer reference this tag' },
      ];
    }

    case 'push':
      return [
        { icon: '↑', text: `Local commits will be pushed to the remote` },
        {
          icon: '☁',
          text: tagOptions?.isNewBranch
            ? 'Remote branch will be published and configured as upstream'
            : 'Remote branch will be updated to match local',
        },
      ];

    case 'fetch':
      return [
        { icon: '↓', text: 'Latest changes will be downloaded from remote' },
        { icon: '●', text: 'No changes to your local branches or working directory' },
      ];

    case 'stash':
      return [
        { icon: '📦', text: 'Your uncommitted changes will be saved temporarily' },
        { icon: '📂', text: 'Working directory will be cleaned to match HEAD' },
      ];

    case 'apply-stash':
    case 'pop-stash':
      return [
        { icon: '📤', text: 'Stashed changes will be restored to working directory' },
        { icon: kind === 'pop-stash' ? '🗑' : '●', text: kind === 'pop-stash' ? 'The stash entry will be removed' : 'The stash entry will be kept' },
      ];

    case 'commit':
      return [
        { icon: '✓', text: 'A new commit will be created from staged changes' },
        { icon: '●', text: `It will become the new HEAD on ${branchDisplay}` },
      ];

    case 'delete-commit':
      return [
        { icon: '✕', text: `Commit ${targetShort} will be removed from history` },
        { icon: '●', text: 'Subsequent commits will be rebased' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'reword':
      return [
        { icon: '✏️', text: `The message of commit ${targetShort} will be rewritten` },
        { icon: '●', text: 'Commit hash will change (history rewrite)' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'rebase-continue':
      return [
        { icon: '►', text: 'Staged resolutions will be committed and next rebase step executed' },
        { icon: '●', text: 'Rebase will continue until all steps are complete or another conflict arises' },
      ];

    case 'rebase-skip':
      return [
        { icon: '»', text: 'The patch for the current commit will be skipped and omitted from history' },
        { icon: '●', text: 'Rebase sequence will proceed directly to the next commit' },
      ];

    case 'rebase-abort':
      return [
        { icon: '✕', text: 'The in-progress rebase operation will be aborted' },
        { icon: '⟲', text: 'Working tree and branch HEAD will be restored to pre-rebase state' },
      ];

    default:
      return [
        { icon: '⚡', text: `${kind} will be executed on ${details.label}` },
      ];
  }
}

/**
 * Returns the exact git commands that will be executed for a given action.
 */
function getGitCommands(
  kind: EdgeKind,
  details: NodeDetails,
  currentBranch: string | null,
  headHash: string,
  mergeStrategy?: 'ff' | 'no-ff' | 'ff-only' | 'squash',
  pushMode?: string,
  mergeMessage?: string,
  actionArgs?: any
): string[] {
  const shortHash = details.hash?.substring(0, 7) ?? details.label;
  const label = details.label;
  // For actions that accept either a branch name or a commit hash,
  // use the branch name if the node is a branch, otherwise use the hash.
  const isBranch = details.kind === 'branch' || details.kind === 'remote-branch';
  const ref = isBranch ? label : shortHash;

  switch (kind) {
    case 'switch':
      // Branches use `git switch`, commits use `git switch --detach`
      return isBranch
        ? [`git switch ${ref}`]
        : [`git switch --detach ${ref}`];

    case 'branch':
      return [`git branch <name> ${shortHash}`];

    case 'create-tracking-branch': {
      const localName = actionArgs?.branchName || label.replace(/^[^/]+\//, '');
      const shouldSwitch = actionArgs?.switch !== false;
      return shouldSwitch
        ? [`git switch -c ${localName} --track ${label}`]
        : [`git branch --track ${localName} ${label}`];
    }

    case 'delete-branch':
      return [`git branch -D ${label}`];

    case 'delete-remote-branch': {
      const parts = label.split('/');
      const remote = parts[0];
      const branch = parts.slice(1).join('/');
      return [`git push ${remote} --delete ${branch}`];
    }

    case 'merge': {
      if (mergeStrategy === 'squash') {
        const message = mergeMessage?.trim() || 'Squash merge ' + (isBranch ? label : details.hash || ref);
        return ['git merge --squash -- ' + ref, 'git commit -m ' + JSON.stringify(message)];
      }
      const strategyFlag =
        mergeStrategy === 'no-ff' ? ' --no-ff' :
        mergeStrategy === 'ff-only' ? ' --ff-only' : '';
      const msgFlag = mergeMessage?.trim() ? ` -m "${mergeMessage.trim().replace(/"/g, '\\"')}"` : '';
      return [`git merge${strategyFlag}${msgFlag} ${ref}`];
    }

    case 'rebase': {
      const flags: string[] = [];
      if (actionArgs?.autostash) flags.push('--autostash');
      if (actionArgs?.rebaseMerges) flags.push('--rebase-merges');
      const flagStr = flags.length > 0 ? ` ${flags.join(' ')}` : '';
      return [`git rebase${flagStr} ${ref}`];
    }

    case 'rebase-interactive': {
      const flags: string[] = [];
      if (actionArgs?.autostash) flags.push('--autostash');
      if (actionArgs?.rebaseMerges) flags.push('--rebase-merges');
      const flagStr = flags.length > 0 ? ` ${flags.join(' ')}` : '';
      return [`git rebase -i${flagStr} ${ref}`];
    }

    case 'rebase-continue':
      return ['git rebase --continue'];

    case 'rebase-skip':
      return ['git rebase --skip'];

    case 'rebase-abort':
      return ['git rebase --abort'];

    case 'cherry-pick':
      return [`git cherry-pick ${shortHash}`];

    case 'revert':
      return [`git revert ${shortHash}`];

    case 'reset':
      return [`git reset --hard ${shortHash}`];

    case 'reset-soft':
      return [`git reset --soft ${shortHash}`];

    case 'reset-mixed':
      return [`git reset --mixed ${shortHash}`];

    case 'create-tag': {
      const name = actionArgs?.tagName || '<name>';
      const msg = actionArgs?.tagMessage;
      if (msg) {
        return [`git tag -a ${name} -m "${msg.replace(/"/g, '\\"')}" ${shortHash}`];
      }
      return [`git tag ${name} ${shortHash}`];
    }

    case 'push-tag': {
      const remote = actionArgs?.remote || 'origin';
      if (actionArgs?.allTags && Array.isArray(actionArgs.allTags) && actionArgs.allTags.length > 0) {
        return [`git push ${remote} ${actionArgs.allTags.join(' ')}`];
      }
      const tag = actionArgs?.tagName || '<tag>';
      return [`git push ${remote} ${tag}`];
    }

    case 'delete-tag': {
      const tag = actionArgs?.tagName || '<tag>';
      return [`git tag -d ${tag}`];
    }

    case 'delete-remote-tag': {
      const remote = actionArgs?.remote || 'origin';
      const tag = actionArgs?.tagName || '<tag>';
      return [`git push ${remote} --delete ${tag}`];
    }

    case 'commit': {
      const msg = actionArgs?.message ? actionArgs.message.replace(/"/g, '\\"') : '<message>';
      const date = actionArgs?.date;
      if (date) {
        return [`git commit --date="${date}" -m "${msg}"`];
      }
      return [`git commit -m "${msg}"`];
    }

    case 'stash':
      return [`git stash push -m "<message>"`];

    case 'apply-stash':
      return [`git stash apply stash@{${(details as any).stashIndex ?? 0}}`];

    case 'pop-stash':
      return [`git stash pop stash@{${(details as any).stashIndex ?? 0}}`];

    case 'stash-drop':
      return [`git stash drop stash@{${(details as any).stashIndex ?? 0}}`];

    case 'push': {
      const pushFlag = pushMode === 'force' ? ' --force' : pushMode === 'force-with-lease' ? ' --force-with-lease' : '';
      const targetBranch = actionArgs?.branch || (isBranch ? label : currentBranch) || currentBranch;
      const remote = actionArgs?.remote || 'origin';
      const setUpstream = actionArgs?.setUpstream ? ' --set-upstream' : '';
      return targetBranch
        ? [`git push${setUpstream} ${remote} ${targetBranch}${pushFlag}`]
        : [`git push${pushFlag}`];
    }

    case 'fetch':
      return [`git fetch --all`];

    case 'delete-commit':
      return [
        `git rebase --onto ${shortHash}^ ${shortHash}`,
      ];

    case 'reword':
      // HEAD commit: simple amend; non-HEAD: interactive rebase
      if (details.hash && details.hash === headHash) {
        return [
          `git commit --amend -m "<new message>"`,
        ];
      }
      return [
        `GIT_SEQUENCE_EDITOR="sed -i 's/^pick ${shortHash}/reword ${shortHash}/'" git rebase -i ${shortHash}^`,
        `git commit --amend -m "<new message>"`,
        `git rebase --continue`,
      ];

    default:
      return [`git ${kind} ${ref}`];
  }
}

export const ActionPreviewPanel = React.memo(ActionPreviewPanelComponent);

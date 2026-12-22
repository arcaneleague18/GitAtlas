import React, { useMemo, useState } from 'react';
import { postMessage } from '../vscode';
import { motion } from 'framer-motion';
import type { ValidAction, ActionArgs, MergeStrategy, MergeabilityResult, NodeDetails, PushStatusResult } from '../types';

import { ACTION_ICONS, getGitCommands, getGraphImpact } from './action-preview';

interface ActionPreviewPanelProps {
  action: ValidAction;
  nodeDetails: NodeDetails;
  headHash: string;
  currentBranch: string | null;
  mergeability?: MergeabilityResult | null;
  isCheckingMerge?: boolean;
  pushStatus?: PushStatusResult | null;
  isCheckingPush?: boolean;
  onProceed: (extraArgs?: ActionArgs) => void;
  onCancel: () => void;
  onSwitchToInteractive?: () => void;
  existingBranches?: string[];
}

const strategies: { value: MergeStrategy; name: string; description: string }[] = [
  { value: 'ff', name: 'Fast-forward', description: 'Move branch pointer forward when possible, otherwise create merge commit' },
  { value: 'no-ff', name: 'No fast-forward', description: 'Always create a merge commit, even if fast-forward is possible' },
  { value: 'ff-only', name: 'Fast-forward only', description: 'Merge only if fast-forward is possible, fail otherwise' },
  { value: 'squash', name: 'Squash merge', description: 'Combine changes into one commit. Commit or stash tracked changes first.' },
];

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
  const pushMode = action.args?.pushMode ?? 'normal';
  const [allowDivergeCommit, setAllowDivergeCommit] = useState(false);

  const [mergeStrategy, setMergeStrategy] = useState<MergeStrategy>('ff');
  const [mergeMessage, setMergeMessage] = useState('');

  const [autostash, setAutostash] = useState(true);
  const [rebaseMerges, setRebaseMerges] = useState(false);

  const defaultTrackingBranchName = useMemo(() => {
    return nodeDetails.label.replace(/^[^/]+\//, '');
  }, [nodeDetails.label]);
  const [trackingBranchName, setTrackingBranchName] = useState(defaultTrackingBranchName);
  const [switchAfterCreate, setSwitchAfterCreate] = useState(true);

  const tagsOnCommit: string[] = useMemo(() => {
    const list = action.args?.tags || nodeDetails.tags || [];
    return Array.from(new Set(list));
  }, [action, nodeDetails.tags]);

  const [tagName, setTagName] = useState('');
  const [tagMessage, setTagMessage] = useState('');

  const [selectedTag, setSelectedTag] = useState(
    action.args?.defaultTag || action.args?.tagName || tagsOnCommit[0] || ''
  );
  const [pushAllTags, setPushAllTags] = useState(false);
  const tagRemote = action.args?.remote || 'origin';

  const isBranchNameTaken = useMemo(() => {
    if (!isTrackingBranchAction) return false;
    const trimmed = trackingBranchName.trim();
    return existingBranches.includes(trimmed);
  }, [isTrackingBranchAction, existingBranches, trackingBranchName]);

  const mergeHasConflicts = isMergeOnly && mergeability?.status === 'conflicts';
  const conflicts = isMergeAction && mergeability && !mergeability.canMerge
    ? mergeability.conflictFiles : isPushOrCommit && pushStatus?.hasConflicts ? pushStatus.conflictFiles : [];
  const disabledReason =
    isMergeAction && isCheckingMerge ? 'Checking mergeability...' :
    isMergeAction && mergeability && !mergeability.canMerge && !mergeHasConflicts ? 'Cannot merge' :
    isPushAction && isCheckingPush ? 'Checking remote repository...' :
    isPushAction && pushStatus && pushStatus.isRemoteUpdated && pushMode !== 'force' && pushMode !== 'force-with-lease' ? 'Cannot push: remote has new changes. Pull or rebase first.' :
    isCommitAction && isCheckingPush ? 'Checking remote repository...' :
    isCommitAction && pushStatus && pushStatus.isRemoteUpdated && !allowDivergeCommit ? 'Remote has new changes. Pull or rebase first, or check "Commit anyway".' :
    isTrackingBranchAction && !trackingBranchName.trim() ? 'Branch name cannot be empty' :
    isTrackingBranchAction && isBranchNameTaken ? 'A local branch with this name already exists' :
    isCreateTagAction && !tagName.trim() ? 'Tag name cannot be empty' :
    isPushTagAction && !pushAllTags && !selectedTag.trim() ? 'Please select or enter a tag to push' :
    isDeleteTagAction && !selectedTag.trim() ? 'Please select a tag to delete' :
    isDeleteRemoteTagAction && !selectedTag.trim() ? 'Please select a tag to delete from remote' :
    undefined;
  const isProceedDisabled = !!disabledReason;

  function selectedOptions(): ActionArgs {
    switch (action.kind) {
      case 'merge': return { mergeStrategy, mergeMessage };
      case 'rebase': return { autostash, rebaseMerges };
      case 'create-tracking-branch': return { branchName: trackingBranchName.trim(), switch: switchAfterCreate };
      case 'create-tag': return { tagName: tagName.trim(), tagMessage: tagMessage.trim() || undefined };
      case 'push-tag': return {
        tagName: pushAllTags ? tagsOnCommit.join(', ') : selectedTag.trim(),
        remote: tagRemote,
        allTags: pushAllTags ? tagsOnCommit : undefined,
      };
      case 'delete-tag': return { tagName: selectedTag.trim() };
      case 'delete-remote-tag': return { tagName: selectedTag.trim(), remote: tagRemote };
      case 'push': return {
        branch: nodeDetails.kind === 'branch' ? nodeDetails.label : currentBranch,
        setUpstream: pushStatus?.status === 'new-branch' || !pushStatus?.remoteBranch,
        remote: pushStatus?.remoteBranch?.split('/')[0],
        pushMode,
      };
      default: return {};
    }
  }

  const options = { ...action.args, ...selectedOptions() };
  const graphImpact = getGraphImpact(action.kind, nodeDetails, shortHead, currentBranch, targetShort, options);
  const commands = getGitCommands(action.kind, nodeDetails, currentBranch, headHash, options);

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
      <div className="action-preview-header">
        <span className="action-preview-icon">{icon}</span>
        <span className="action-preview-title">{action.label}</span>
      </div>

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

      {conflicts.length > 0 && (
        <div className="mergeability-conflicts">
          <div className="mergeability-conflicts-title">Conflicting files{isPushOrCommit ? ' with remote' : ''}</div>
          {conflicts.map((f, i) => (
            <div key={i} className="mergeability-conflict-file">
              <span className="mergeability-conflict-icon">{isPushOrCommit ? '!' : '⚠'}</span>
              <span>{f}</span>
              <button type="button" className="conflict-inspect-button"
                title="Compare current content with the predicted conflict without merging"
                onClick={() => postMessage({
                  type: 'inspect-conflict', filePath: f, headHash,
                  ref: isPushOrCommit ? pushStatus?.remoteBranch ?? '' :
                    nodeDetails.kind === 'branch' || nodeDetails.kind === 'remote-branch'
                      ? nodeDetails.label : nodeDetails.hash ?? nodeDetails.nodeId,
                })}>Inspect</button>
            </div>
          ))}
        </div>
      )}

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

      <div className="action-preview-section">
        <div className="action-preview-section-label">What this does</div>
        <div className="action-preview-description">
          {isCommitAction && action.args?.message
            ? `Commit ${action.args.stagedCount ? `${action.args.stagedCount} ` : ''}staged file${action.args.stagedCount !== 1 ? 's' : ''} with message: "${action.args.message}"`
            : isCreateTagAction
            ? `Create a new Git tag at commit ${targetShort}`
            : isPushTagAction
            ? `Push Git tag "${pushAllTags ? tagsOnCommit.join(', ') : (selectedTag || tagsOnCommit[0] || '')}" onto remote (${tagRemote})`
            : isDeleteTagAction
            ? `Delete local Git tag "${selectedTag || tagsOnCommit[0] || ''}"`
            : isDeleteRemoteTagAction
            ? `Delete Git tag "${selectedTag || tagsOnCommit[0] || ''}" from remote repository (${tagRemote})`
            : action.description}
        </div>
      </div>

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

      <div className="action-preview-section">
        <div className="action-preview-section-label">Commands</div>
        <div className="action-preview-commands">
          {commands.map((cmd, i) => (
            <div key={i} className="action-preview-command-line">
              <span className="action-preview-command-prompt">$</span>
              <code>{cmd}</code>
            </div>
          ))}
        </div>
      </div>

      {action.isDangerous && (
        <div className="action-preview-warning">
          <span className="action-preview-warning-icon">⚠</span>
          <span>This action is destructive and cannot be easily undone.</span>
        </div>
      )}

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

      {isMergeOnly && (
        <div className="action-preview-section">
          <div className="action-preview-section-label">Merge Strategy</div>
          <div className="merge-strategy-options">
            {strategies.map(({ value, name, description }) => (
              <label key={value} className={`merge-strategy-option ${mergeStrategy === value ? 'selected' : ''}`}>
                <input type="radio" name="mergeStrategy" value={value}
                  checked={mergeStrategy === value} onChange={() => setMergeStrategy(value)} />
                <div className="merge-strategy-content">
                  <span className="merge-strategy-name">{name}</span>
                  <span className="merge-strategy-desc">{description}</span>
                </div>
              </label>
            ))}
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

      {(isPushTagAction || isDeleteTagAction || isDeleteRemoteTagAction) && (
        <div className="action-preview-section tag-options">
          <label className="action-preview-section-label" htmlFor="action-tag">
            {isPushTagAction ? 'Select Tag to Push' : isDeleteTagAction ? 'Select Tag to Delete' : 'Select Remote Tag to Delete'}
          </label>
          {tagsOnCommit.length > 1 ? (
            <select
              id="action-tag"
              value={pushAllTags ? '' : selectedTag}
              onChange={event => {
                const value = event.target.value;
                setPushAllTags(!value);
                if (value) setSelectedTag(value);
              }}
            >
              {tagsOnCommit.map(tag => <option key={tag} value={tag}>{tag}</option>)}
              {isPushTagAction && <option value="">Push all tags ({tagsOnCommit.join(', ')})</option>}
            </select>
          ) : tagsOnCommit.length === 1 ? (
            <strong className={isPushTagAction ? '' : 'danger'}>🏷 {selectedTag}</strong>
          ) : (
            <input id="action-tag" value={selectedTag} placeholder="v1.0.0"
              onChange={event => setSelectedTag(event.target.value)} />
          )}
          {!isDeleteTagAction && <span>Remote: {tagRemote}</span>}
        </div>
      )}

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
          onClick={() => onProceed(options)}
          disabled={isProceedDisabled}
          aria-disabled={isProceedDisabled}
          title={disabledReason ?? (mergeHasConflicts ? 'Merge will produce conflicts. Click to merge and open conflict resolution editor.' : undefined)}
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

export const ActionPreviewPanel = React.memo(ActionPreviewPanelComponent);

import { useVSCodeMessage } from '../hooks/useVSCodeMessage';
import { getTimeAgo, getCommitGitHub } from '../commit-display';
import { useEffect, useCallback, useState, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useGraphStore } from '../store/graph.store';
import { postMessage } from '../vscode';
import { DiffStatBar } from './DiffStatBar';
import { ActionButton } from './ActionButton';
import { ActionPreviewPanel } from './ActionPreviewPanel';
import { InteractiveRebaseModal } from './InteractiveRebaseModal';
import { CommitIdentityPicker } from './CommitIdentityPicker';
import type { GitIdentityProfile, ExtensionToWebviewMessage } from '../types';
import type { NodeDetails, ActionKind, ActionArgs, ValidAction, PushStatusResult, RebaseCommitItem } from '../types';
import { workingChanges, WorkingChanges } from './WorkingChanges';
import EditIcon from '../../../resources/icons/edit.svg';

function targetRef(node: NodeDetails): string {
  return node.kind === 'branch' || node.kind === 'remote-branch' ? node.label : node.hash || node.label;
}

export function NodeInspector() {
  const {
    isInspectorOpen,
    selectedNodeDetails,
    validActions,
    closeInspector,
    githubContext,
    headHash,
    currentBranch,
    rebaseSelection,
    graphNodes,
    commitCount,
    repositoryState,
    rebaseProgress,
    branchColors,
  } = useGraphStore();

  const localBranches = useMemo(() => {
    return (branchColors || []).filter((b) => !b.isRemote).map((b) => b.name);
  }, [branchColors]);

  const [pendingAction, setPendingAction] = useState<ValidAction | null>(null);

  const [mergeability, setMergeability] = useState<Extract<ExtensionToWebviewMessage, { type: 'mergeability-result' }> | null>(null);
  const [isCheckingMerge, setIsCheckingMerge] = useState(false);

  const [pushStatus, setPushStatus] = useState<PushStatusResult | null>(null);
  const [isCheckingPush, setIsCheckingPush] = useState(false);

  const [isEditingMessage, setIsEditingMessage] = useState(false);
  const [editedMessage, setEditedMessage] = useState('');
  const [showEditConfirm, setShowEditConfirm] = useState(false);

  const [commitInputMessage, setCommitInputMessage] = useState('');
  const [isGeneratingMessage, setIsGeneratingMessage] = useState(false);
  const [commitIdentity, setCommitIdentity] = useState<GitIdentityProfile | undefined>();
  const [isCommitting, setIsCommitting] = useState(false);
  const [commitError, setCommitError] = useState('');

  const [backdateEnabled, setBackdateEnabled] = useState(false);
  const [backdateValue, setBackdateValue] = useState('');

  const [isInteractiveRebaseOpen, setIsInteractiveRebaseOpen] = useState(false);
  const [interactiveRebaseBaseRef, setInteractiveRebaseBaseRef] = useState('');
  const [interactiveRebaseTargetLabel, setInteractiveRebaseTargetLabel] = useState('');
  const [interactiveRebaseCommits, setInteractiveRebaseCommits] = useState<RebaseCommitItem[]>([]);
  const [isFetchingRebaseCommits, setIsFetchingRebaseCommits] = useState(false);
  const [rebaseCommitsError, setRebaseCommitsError] = useState<string | undefined>(undefined);

  useVSCodeMessage(msg => {
    switch (msg.type) {
      case 'commit-message-generated':
        setCommitInputMessage(msg.message);
        setIsGeneratingMessage(false);
        break;
      case 'commit-result':
        setIsCommitting(false);
        setCommitError(msg.error || '');
        if (msg.success) {
          setCommitInputMessage('');
          setBackdateEnabled(false);
          setBackdateValue('');
        }
        break;
      case 'mergeability-result':
        if (msg.nodeId !== selectedNodeDetails?.nodeId) return;
        setMergeability(msg);
        setIsCheckingMerge(false);
        break;
      case 'push-status-result':
        if (msg.nodeId !== selectedNodeDetails?.nodeId) return;
        setPushStatus(msg);
        setIsCheckingPush(false);
        break;
      case 'rebase-commits-result':
        if (msg.baseRef !== interactiveRebaseBaseRef) return;
        setInteractiveRebaseCommits(msg.commits);
        setIsFetchingRebaseCommits(false);
        setRebaseCommitsError(msg.error);
        break;
      case 'interactive-rebase-result':
        if (msg.success) {
          if (rebaseSelection.size) closeInspector();
          setIsInteractiveRebaseOpen(false);
          setInteractiveRebaseCommits([]);
        }
        break;
    }
  });

  useEffect(() => {
    setPendingAction(null);
    setMergeability(null);
    setIsCheckingMerge(false);
    setPushStatus(null);
    setIsCheckingPush(false);
    setIsEditingMessage(false);
    setEditedMessage('');
    setShowEditConfirm(false);
    setIsInteractiveRebaseOpen(false);
    setInteractiveRebaseCommits([]);
    setIsFetchingRebaseCommits(false);
    setRebaseCommitsError(undefined);
  }, [selectedNodeDetails?.nodeId, rebaseSelection]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isInteractiveRebaseOpen) {
          setIsInteractiveRebaseOpen(false);
          setInteractiveRebaseCommits([]);
        } else if (pendingAction) {
          setPendingAction(null);
        } else if (isInspectorOpen || rebaseSelection.size) {
          closeInspector();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [rebaseSelection, isInspectorOpen, closeInspector, pendingAction, isInteractiveRebaseOpen]);

  const openInteractiveRebaseModal = useCallback((ref: string, label: string) => {
    setInteractiveRebaseBaseRef(ref);
    setInteractiveRebaseTargetLabel(label);
    setIsInteractiveRebaseOpen(true);
    setIsFetchingRebaseCommits(true);
    setRebaseCommitsError(undefined);
    setInteractiveRebaseCommits([]);
    postMessage({
      type: 'get-rebase-commits',
      baseRef: ref,
      includeBase: rebaseSelection.size > 0,
    });
  }, [rebaseSelection]);

  const handleAction = useCallback(
    (kind: ActionKind, args?: ActionArgs) => {
      if (kind === 'delete-commit' && selectedNodeDetails) {
        const data = graphNodes.get(selectedNodeDetails.nodeId)?.data;
        if (data?.kind === 'commit' && data.isOrphaned) {
          postMessage({ type: 'delete-lost-commits', hashes: [data.hash] });
          return;
        }
      }
      if (kind === 'rebase-interactive' && selectedNodeDetails) {
        const ref = targetRef(selectedNodeDetails);
        openInteractiveRebaseModal(ref, selectedNodeDetails.label);
        return;
      }

      if (kind === 'commit' && selectedNodeDetails) {
        const changes = args?.stagedCount
          ? `${args.stagedCount} staged file${args.stagedCount !== 1 ? 's' : ''}`
          : 'changes';
        const identity = commitIdentity ? ` as ${commitIdentity.name} <${commitIdentity.email}>` : '';
        setPendingAction({
          kind,
          label: `Commit to "${currentBranch ?? 'HEAD'}"`,
          description: `Commit ${changes} to ${currentBranch ?? 'HEAD'}${identity}`,
          enabled: true,
          isDangerous: false,
          args: { ...args, profileId: commitIdentity?.id },
        });
        setPushStatus(null);
        setIsCheckingPush(true);
        postMessage({
          type: 'check-push-status',
          nodeId: selectedNodeDetails.nodeId,
          branch: currentBranch || undefined,
        });
        return;
      }

      if (kind === 'create-tag' || kind === 'push-tag' || kind === 'delete-tag' || kind === 'delete-remote-tag') {
        const options = {
          'create-tag': ['Create Tag', 'Create a new tag on commit ' + (selectedNodeDetails?.hash?.slice(0, 7) ?? ''), false],
          'push-tag': ['Push Tags to Remote', 'Push tag(s) to remote repository (origin)', false],
          'delete-tag': ['Delete Tag', 'Delete tag from local repository', true],
          'delete-remote-tag': ['Delete Tag from Remote', 'Delete tag from remote repository (origin)', true],
        } as const satisfies Record<typeof kind, readonly [string, string, boolean]>;
        const [label, description, isDangerous] = options[kind];
        setPendingAction({
          kind, label, description, isDangerous, enabled: true,
          args: { ...args, tags: selectedNodeDetails?.tags },
        });
        return;
      }

      const action = validActions.find(a =>
        a.kind === kind && (kind !== 'delete-branch' || a.args?.branchName === args?.branchName)
      );
      if (action) {
        setPendingAction({ ...action, args });
        if ((kind === 'merge' || kind === 'rebase') && selectedNodeDetails) {
          setMergeability(null);
          setIsCheckingMerge(true);
          const ref = targetRef(selectedNodeDetails);
          postMessage({
            type: 'check-mergeability',
            nodeId: selectedNodeDetails.nodeId,
            ref,
            action: kind,
          });
        }
        if (kind === 'push' && selectedNodeDetails) {
          setPushStatus(null);
          setIsCheckingPush(true);
          const branch = selectedNodeDetails.kind === 'branch'
            ? selectedNodeDetails.label
            : (currentBranch || undefined);
          postMessage({
            type: 'check-push-status',
            nodeId: selectedNodeDetails.nodeId,
            branch,
          });
        }
      }
    },
    [validActions, selectedNodeDetails, currentBranch, commitIdentity, graphNodes, openInteractiveRebaseModal]
  );

  function runRebaseAction(type: 'rebase-continue' | 'rebase-skip' | 'rebase-abort') {
    if (validActions.some(action => action.kind === type)) handleAction(type);
    else postMessage({ type });
  }

  const handleProceed = useCallback((extraArgs?: ActionArgs) => {
    if (pendingAction && selectedNodeDetails) {
      if (pendingAction.kind === 'commit') {
        if (isCommitting) return;
        const message = pendingAction.args?.message;
        if (!message?.trim()) {
          setPendingAction(null);
          setCommitError('Enter a commit message before committing.');
          return;
        }
        setIsCommitting(true);
        setCommitError('');
        postMessage({
          type: 'commit-staged',
          message,
          date: pendingAction.args?.date,
          profileId: pendingAction.args?.profileId,
        });
      } else {
        postMessage({
          type: 'action-requested',
          action: pendingAction.kind,
          nodeId: selectedNodeDetails.nodeId,
          args: { ...pendingAction.args, ...extraArgs },
        });
      }
      setPendingAction(null);
      setMergeability(null);
      setPushStatus(null);
    }
  }, [pendingAction, selectedNodeDetails, isCommitting]);

  const handleCancel = useCallback(() => {
    setPendingAction(null);
    setMergeability(null);
    setPushStatus(null);
  }, []);

  const details = selectedNodeDetails;
  const maxChanges = details?.diffStats
    ? Math.max(...details.diffStats.map((s) => s.insertions + s.deletions), 1)
    : 1;

  const oldest = useMemo(() => {
    let remaining = rebaseSelection.size;
    let id = headHash;
    while (remaining && id) {
      const data = graphNodes.get(id)?.data;
      if (data?.kind !== 'commit' || data.parentHashes.length > 1) break;
      if (rebaseSelection.has(id) && --remaining === 0) return id;
      id = data.parentHashes[0] ?? '';
    }
    return undefined;
  }, [graphNodes, headHash, rebaseSelection]);

  return (
    <>
      {rebaseSelection.size > 0 && (
        <div className="graph-rebase-selection glass">
          <span>{rebaseSelection.size} selected</span>
          {oldest ? (
            <button className="interactive-rebase-btn interactive-rebase-btn-start"
              onClick={() => openInteractiveRebaseModal(oldest, oldest.slice(0, 7))}>
              Interactive Rebase
            </button>
          ) : <span>Select commits on HEAD after the last merge.</span>}
          <button className="interactive-rebase-btn" onClick={closeInspector}>Clear</button>
        </div>
      )}
      {createPortal(
        <AnimatePresence>
          {isInteractiveRebaseOpen && (
            <InteractiveRebaseModal
              baseRef={interactiveRebaseBaseRef}
              targetLabel={interactiveRebaseTargetLabel}
              initialSelection={rebaseSelection}
              currentBranch={currentBranch}
              commits={interactiveRebaseCommits}
              isLoading={isFetchingRebaseCommits}
              error={rebaseCommitsError}
              onExecute={(items, options) => {
                postMessage({
                  type: 'execute-interactive-rebase',
                  baseRef: interactiveRebaseBaseRef,
                  items,
                  options: { ...options, includeBase: rebaseSelection.size > 0 },
                });
              }}
              onCancel={() => {
                setIsInteractiveRebaseOpen(false);
                setInteractiveRebaseCommits([]);
              }}
            />
          )}
        </AnimatePresence>, document.body
      )}
    <AnimatePresence>
      {isInspectorOpen && (
        <motion.div
          className="node-inspector glass"
          initial={{ x: '100%', opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: '100%', opacity: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
        >
          <div className="inspector-header">
            <div className="inspector-title">
              <span className="inspector-kind-icon">
                {getKindIcon(details?.kind)}
              </span>
              <span className="inspector-kind-label">
                {details?.kind?.replace('-', ' ') ?? 'Node'}
              </span>
            </div>
            <button
              className="inspector-close"
              onClick={closeInspector}
              title="Close (Esc)"
            >
              ✕
            </button>
          </div>

          <div className="inspector-body">
            {!details ? (
              <div className="inspector-loading">
                <div className="inspector-loading-spinner" />
                <span>Loading details...</span>
              </div>
            ) : (
              <motion.div
                className="inspector-sections"
                initial="hidden"
                animate="visible"
                variants={{
                  visible: {
                    transition: { staggerChildren: 0.06 },
                  },
                }}
              >
                {repositoryState === 'rebasing' && (() => {
                  const conflictedCount = details.workingDirectoryStatus?.conflicted?.length ?? 0;
                  return (
                    <motion.div
                      className="inspector-section rebase-progress-card"
                      variants={sectionVariants}
                      style={{
                        background: 'rgba(217, 119, 6, 0.12)',
                        border: '1px solid rgba(217, 119, 6, 0.4)',
                        borderRadius: '8px',
                        padding: '14px 16px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span style={{ fontWeight: 600, color: '#f59e0b', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>⤴</span>
                          <span>Rebase in Progress</span>
                        </span>
                        {rebaseProgress && (
                          <span style={{
                            fontSize: '11px',
                            background: 'rgba(217, 119, 6, 0.25)',
                            color: '#f59e0b',
                            padding: '2px 8px',
                            borderRadius: '12px',
                            fontWeight: 600,
                          }}>
                            Step {rebaseProgress.currentStep} of {rebaseProgress.totalSteps}
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px', lineHeight: '1.4' }}>
                        {conflictedCount > 0 ? (
                          <span>
                            Rebase paused due to <strong>{conflictedCount} conflict{conflictedCount !== 1 ? 's' : ''}</strong>.
                            Resolve and stage the conflicted files below, then click Continue.
                          </span>
                        ) : (
                          <span>
                            Conflicts resolved or changes staged. You can now continue the rebase or skip this step.
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        <button
                          className="action-button"
                          disabled={conflictedCount > 0}
                          onClick={() => runRebaseAction('rebase-continue')}
                          title={conflictedCount > 0 ? 'Resolve and stage conflicts before continuing' : 'Continue rebase with resolved changes'}
                          style={{ flex: 1, minWidth: '120px', justifyContent: 'center' }}
                        >
                          <span className="action-button-icon">►</span>
                          <span className="action-button-label">Continue</span>
                        </button>

                        <button
                          className="action-button danger"
                          onClick={() => runRebaseAction('rebase-skip')}
                          title="Skip the current commit and proceed with remaining rebase"
                          style={{ minWidth: '80px', justifyContent: 'center' }}
                        >
                          <span className="action-button-icon">»</span>
                          <span className="action-button-label">Skip</span>
                        </button>

                        <button
                          className="action-button danger"
                          onClick={() => runRebaseAction('rebase-abort')}
                          title="Abort rebase and restore original branch state"
                          style={{ minWidth: '80px', justifyContent: 'center' }}
                        >
                          <span className="action-button-icon">✕</span>
                          <span className="action-button-label">Abort</span>
                        </button>
                      </div>
                    </motion.div>
                  );
                })()}

                {repositoryState === 'merging' && (() => {
                  const conflictedCount = details.workingDirectoryStatus?.conflicted?.length ?? 0;
                  return (
                    <motion.div
                      className="inspector-section merge-progress-card"
                      variants={sectionVariants}
                      style={{
                        background: 'rgba(59, 130, 246, 0.12)',
                        border: '1px solid rgba(59, 130, 246, 0.4)',
                        borderRadius: '8px',
                        padding: '14px 16px',
                        marginBottom: '16px',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                        <span style={{ fontWeight: 600, color: '#3b82f6', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                          <span>&#x2B95;</span>
                          <span>Merge in Progress</span>
                        </span>
                        {conflictedCount > 0 && (
                          <span style={{
                            fontSize: '11px',
                            background: 'rgba(239, 68, 68, 0.25)',
                            color: '#f87171',
                            padding: '2px 8px',
                            borderRadius: '12px',
                            fontWeight: 600,
                          }}>
                            {conflictedCount} conflict{conflictedCount !== 1 ? 's' : ''}
                          </span>
                        )}
                      </div>

                      <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '12px', lineHeight: '1.4' }}>
                        {conflictedCount > 0 ? (
                          <span>
                            Merge has <strong>{conflictedCount} conflict{conflictedCount !== 1 ? 's' : ''}</strong>.
                            Resolve the conflicted files, stage your changes, then click Complete Merge.
                          </span>
                        ) : (
                          <span>
                            Merge in progress. Stage resolved files and complete the merge, or abort to cancel.
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                        {conflictedCount > 0 && (
                          <button
                            className="action-button"
                            onClick={() => postMessage({ type: 'resolve-conflicts' })}
                            title="Open conflicted files in the editor"
                            style={{ flex: 1, minWidth: '120px', justifyContent: 'center' }}
                          >
                            <span className="action-button-icon">&#x2699;</span>
                            <span className="action-button-label">Resolve</span>
                          </button>
                        )}

                        <button
                          className="action-button"
                          disabled={conflictedCount > 0}
                          onClick={() => postMessage({ type: 'merge-continue' })}
                          title={conflictedCount > 0 ? 'Resolve and stage conflicts before completing' : 'Commit the resolved merge'}
                          style={{ flex: 1, minWidth: '120px', justifyContent: 'center' }}
                        >
                          <span className="action-button-icon">&#x25BA;</span>
                          <span className="action-button-label">Complete</span>
                        </button>

                        <button
                          className="action-button danger"
                          onClick={() => postMessage({ type: 'merge-abort' })}
                          title="Abort merge and restore pre-merge state"
                          style={{ minWidth: '80px', justifyContent: 'center' }}
                        >
                          <span className="action-button-icon">&#x2715;</span>
                          <span className="action-button-label">Abort</span>
                        </button>
                      </div>
                    </motion.div>
                  );
                })()}

                {details.hash && (
                  <motion.div
                    className="inspector-section"
                    variants={sectionVariants}
                  >
                    <div className="inspector-section-title">Commit</div>

                    <div className="inspector-field">
                      <span className="inspector-field-label">Hash</span>
                      <span className="inspector-field-value mono">
                        {details.hash}
                      </span>
                    </div>

                    {details.author && (
                      <div className="inspector-field">
                        <span className="inspector-field-label">Author</span>
                        <div className="inspector-author">
                          <div className="inspector-avatar">
                            {details.author.charAt(0).toUpperCase()}
                          </div>
                          <div className="inspector-author-info">
                            <span className="inspector-author-name">
                              {details.author}
                            </span>
                            {details.authorEmail && (
                              <span className="inspector-author-email">
                                {details.authorEmail}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {details.coAuthors && details.coAuthors.length > 0 && (
                      <div className="inspector-field">
                        <span className="inspector-field-label">
                          Co-author{details.coAuthors.length > 1 ? 's' : ''}
                        </span>
                        <div className="inspector-coauthors">
                          {details.coAuthors.map((ca, i) => (
                            <div className="inspector-author inspector-coauthor" key={i}>
                              <div className="inspector-avatar inspector-avatar-sm">
                                {ca.name.charAt(0).toUpperCase()}
                              </div>
                              <div className="inspector-author-info">
                                <span className="inspector-author-name">
                                  {ca.name}
                                </span>
                                <span className="inspector-author-email">
                                  {ca.email}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {details.timestamp && (
                      <div className="inspector-field">
                        <span className="inspector-field-label">Date</span>
                        <span className="inspector-field-value">
                          {new Date(
                            details.timestamp * 1000
                          ).toLocaleString()}
                          <span className="inspector-time-ago">
                            {' '}
                            ({getTimeAgo(details.timestamp)})
                          </span>
                        </span>
                      </div>
                    )}

                    {details.parentHashes && details.parentHashes.length > 0 && (
                      <div className="inspector-field">
                        <span className="inspector-field-label">
                          {details.parentHashes.length > 1
                            ? 'Parents'
                            : 'Parent'}
                        </span>
                        <span className="inspector-field-value mono">
                          {details.parentHashes
                            .map((h) => h.substring(0, 7))
                            .join(', ')}
                        </span>
                      </div>
                    )}
                  </motion.div>
                )}

                {details.message && (
                  <motion.div
                    className="inspector-section"
                    variants={sectionVariants}
                  >
                    <div className="inspector-section-title">
                      Message
                      {details.hash && !isEditingMessage && (
                        <button
                          className="inspector-edit-btn"
                          title="Edit commit message"
                          onClick={() => {
                            if (showEditConfirm) {
                              setShowEditConfirm(false);
                              setEditedMessage(details.message ?? '');
                              setIsEditingMessage(true);
                            } else {
                              setEditedMessage(details.message ?? '');
                              setShowEditConfirm(true);
                            }
                          }}
                        >
                          <img src={EditIcon} style={{ width: '1.2em', height: '1.2em' }} alt="Edit" />
                        </button>
                      )}
                    </div>

                    <AnimatePresence mode="wait">
                      {showEditConfirm && !isEditingMessage ? (
                        <motion.div
                          key="confirm"
                          className="inspector-edit-confirm"
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.2 }}
                        >
                          <div className="inspector-edit-warning">
                            <span className="inspector-edit-warning-icon">⚠️</span>
                            <span>
                              Editing a commit message <strong>rewrites Git history</strong>.
                              {headHash !== details.hash && ' This will trigger an interactive rebase.'}
                              {' '}Are you sure?
                            </span>
                          </div>
                          
                          <div className="file-search-commands-block" style={{ margin: '0 14px 12px', width: 'auto' }}>
                            {headHash === details.hash ? (
                              <div className="file-search-command-line">
                                <span className="file-search-command-prompt">$</span>
                                <code>git commit --amend -m "&lt;new message&gt;"</code>
                              </div>
                            ) : (
                              <>
                                <div className="file-search-command-line">
                                  <span className="file-search-command-prompt">$</span>
                                  <code>GIT_SEQUENCE_EDITOR="..." git rebase -i {details.hash?.substring(0, 7)}^</code>
                                </div>
                                <div className="file-search-command-line">
                                  <span className="file-search-command-prompt">$</span>
                                  <code>git commit --amend -m "&lt;new message&gt;"</code>
                                </div>
                                <div className="file-search-command-line">
                                  <span className="file-search-command-prompt">$</span>
                                  <code>git rebase --continue</code>
                                </div>
                              </>
                            )}
                          </div>

                          <div className="inspector-edit-confirm-actions">
                            <button
                              className="inspector-edit-confirm-btn proceed"
                              onClick={() => {
                                setShowEditConfirm(false);
                                setIsEditingMessage(true);
                              }}
                            >
                              Yes, Edit
                            </button>
                            <button
                              className="inspector-edit-confirm-btn cancel"
                              onClick={() => setShowEditConfirm(false)}
                            >
                              Cancel
                            </button>
                          </div>
                        </motion.div>
                      ) : isEditingMessage ? (
                        <motion.div
                          key="editor"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.15 }}
                        >
                          <textarea
                            className="inspector-message-editor"
                            value={editedMessage}
                            onChange={(e) => setEditedMessage(e.target.value)}
                            autoFocus
                            rows={4}
                          />
                          <div className="inspector-edit-confirm-actions">
                            <button
                              className="inspector-edit-confirm-btn proceed"
                              disabled={!editedMessage.trim() || editedMessage === details.message}
                              title={!editedMessage.trim() ? 'Enter a new commit message' : editedMessage === details.message ? 'Message is unchanged' : 'Save new commit message'}
                              onClick={() => {
                                postMessage({
                                  type: 'reword-commit',
                                  hash: details.hash!,
                                  newMessage: editedMessage.trim(),
                                });
                                setIsEditingMessage(false);
                                setEditedMessage('');
                              }}
                            >
                              Save
                            </button>
                            <button
                              className="inspector-edit-confirm-btn cancel"
                              onClick={() => {
                                setIsEditingMessage(false);
                                setEditedMessage('');
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </motion.div>
                      ) : (
                        <motion.div
                          key="display"
                          initial={{ opacity: 0 }}
                          animate={{ opacity: 1 }}
                        >
                          <div className="inspector-message">{details.message}</div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                )}

                {githubContext && details.hash && (() => {
                  const data = graphNodes.get(details.nodeId)?.data;
                  const { ciStatus, prs } = getCommitGitHub(githubContext, details.hash, data?.kind === 'commit' ? data.branches : []);
                  if (!ciStatus && prs.length === 0) return null;

                  return (
                    <motion.div
                      className="inspector-section"
                      variants={sectionVariants}
                    >
                      <div className="inspector-section-title">GitHub</div>
                      
                      {ciStatus && (
                        <div className="inspector-field">
                          <span className="inspector-field-label">Status</span>
                          <span className="inspector-field-value">
                            <span className={`github-badge ci-status ${ciStatus.state}`}>
                              {ciStatus.state === 'success' ? '✔️' : ciStatus.state === 'failure' ? '❌' : '⏳'}
                            </span>
                            {' '}
                            {ciStatus.description && <span className="text-muted">{ciStatus.description}</span>}
                          </span>
                        </div>
                      )}

                      {prs.length > 0 && (
                        <div className="inspector-field" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '8px' }}>
                          <span className="inspector-field-label">Pull Requests</span>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                            {prs.map(pr => (
                              <a 
                                key={pr.number} 
                                href={pr.url} 
                                target="_blank" 
                                rel="noreferrer"
                                className="github-pr-link"
                                style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--text-primary)', textDecoration: 'none' }}
                              >
                                <span className="github-badge pr">#{pr.number}</span>
                                <span>{pr.title}</span>
                              </a>
                            ))}
                          </div>
                        </div>
                      )}
                    </motion.div>
                  );
                })()}

                {details.kind === 'working-directory' && (() => {
                  const changes = workingChanges(details.workingDirectoryStatus);
                  const { stagedCount, totalCount } = changes;
                  const message = commitInputMessage.trim();
                  const canCommit = !isCommitting && !!message && stagedCount > 0;
                  const previewCommit = () => {
                    if (canCommit) handleAction('commit', {
                      message,
                      date: backdateEnabled && backdateValue ? backdateValue : undefined,
                      stagedCount,
                    });
                  };

                  return (
                    <motion.div
                      className="inspector-section commit-panel-card"
                      variants={sectionVariants}
                    >
                      <div className="inspector-section-title">
                        Commit Changes
                      </div>

                      <CommitIdentityPicker onChange={setCommitIdentity} disabled={isCommitting} />
                      {commitError && <div className="commit-identity-error" role="alert">{commitError}</div>}

                      <div className="commit-input-wrapper">
                        <textarea
                          className="commit-textarea"
                          placeholder="Message (Ctrl+Enter to commit)..."
                          value={commitInputMessage}
                          onChange={(e) => setCommitInputMessage(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              previewCommit();
                            }
                          }}
                          rows={3}
                        />
                        <button
                          className="generate-ai-btn"
                          disabled={isGeneratingMessage || totalCount === 0}
                          onClick={() => {
                            setIsGeneratingMessage(true);
                            postMessage({ type: 'generate-commit-message' });
                          }}
                          title={isGeneratingMessage ? 'Generating...' : totalCount === 0 ? 'No changes to generate a message for' : 'Generate commit message using AI'}
                        >
                          {isGeneratingMessage ? 'Generating...' : 'Generate 🪄'}
                        </button>
                      </div>

                      {(() => {
                        const headNode = headHash ? graphNodes.get(headHash) : undefined;
                        const headTimestamp = headNode?.data.kind === 'commit'
                          ? headNode.data.timestamp
                          : undefined;

                        const toLocalDatetime = (ts: number) => {
                          const d = new Date(ts * 1000);
                          const pad = (n: number) => n.toString().padStart(2, '0');
                          return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
                        };

                        const minDate = headTimestamp ? toLocalDatetime(headTimestamp) : undefined;
                        const maxDate = toLocalDatetime(Math.floor(Date.now() / 1000));

                        const handleDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
                          let val = e.target.value;
                          if (minDate && val < minDate) val = minDate;
                          if (val > maxDate) val = maxDate;
                          setBackdateValue(val);
                        };

                        return (
                          <div className="backdate-row">
                            <button
                              className={`backdate-toggle-btn ${backdateEnabled ? 'active' : ''}`}
                              onClick={() => {
                                if (!backdateEnabled) {
                                  setBackdateEnabled(true);
                                  setBackdateValue(maxDate);
                                } else {
                                  setBackdateEnabled(false);
                                  setBackdateValue('');
                                }
                              }}
                              title="Set a custom commit date"
                            >
                              📅 {backdateEnabled ? 'Date:' : 'Set date'}
                            </button>
                            {backdateEnabled && (
                              <input
                                type="datetime-local"
                                className="backdate-input"
                                value={backdateValue}
                                min={minDate}
                                max={maxDate}
                                onChange={handleDateChange}
                              />
                            )}
                            {backdateEnabled && backdateValue && (
                              <div className="backdate-command-preview">
                                <span className="backdate-command-prompt">$</span>
                                <code>git commit --date="{backdateValue}" -m "{commitInputMessage.trim() ? commitInputMessage.trim().substring(0, 40) + (commitInputMessage.trim().length > 40 ? '...' : '') : '<message>'}"</code>
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      <button
                        className="primary-commit-btn"
                        disabled={!canCommit}
                        title={stagedCount === 0 ? 'Stage files before committing' : !commitInputMessage.trim() ? 'Enter a commit message' : `Commit ${stagedCount} staged file${stagedCount !== 1 ? 's' : ''}`}
                        onClick={previewCommit}
                      >
                        {isCommitting ? 'Committing…' : `✓ Commit to ${currentBranch ?? 'HEAD'} (${stagedCount} staged)`}
                      </button>

                      <button
                        className="secondary-commit-btn"
                        disabled={isCommitting || stagedCount === 0 || commitCount === 0}
                        title={commitCount === 0 ? 'No previous commit to amend' : stagedCount === 0 ? 'Stage files before amending' : `Amend previous commit with ${stagedCount} staged file${stagedCount !== 1 ? 's' : ''}`}
                        onClick={() => {
                          postMessage({ type: 'amend-commit' });
                        }}
                      >
                        Include with previous commit ({stagedCount} staged)
                      </button>

                      <WorkingChanges {...changes} />
                    </motion.div>
                  );
                })()}

                {details.kind !== 'working-directory' && details.diffStats && details.diffStats.length > 0 && (
                  <motion.div
                    className="inspector-section"
                    variants={sectionVariants}
                  >
                    <div className="inspector-section-title">
                      Changes
                      <span className="inspector-section-badge">
                        {details.totalFilesChanged} file
                        {details.totalFilesChanged !== 1 ? 's' : ''}
                      </span>
                    </div>

                    <div className="inspector-diff-summary">
                      <span className="diff-summary-add">
                        +{details.totalInsertions}
                      </span>
                      <span className="diff-summary-del">
                        −{details.totalDeletions}
                      </span>
                    </div>

                    <div className="inspector-diff-list">
                      {details.diffStats.map((stat) => (
                        <DiffStatBar
                          key={stat.path}
                          stat={stat}
                          maxChanges={maxChanges}
                          commitHash={details.hash}
                        />
                      ))}
                    </div>
                  </motion.div>
                )}

                {validActions.length > 0 && (
                  <motion.div
                    className="inspector-section"
                    variants={sectionVariants}
                  >
                    <div className="inspector-section-title">Actions</div>
                    <div className="inspector-actions-grid">
                      {validActions.map(action => (
                        <ActionButton
                          key={action.kind + ':' + (action.args?.branchName ?? '')}
                          action={action}
                          onAction={handleAction}
                        />
                      ))}
                    </div>
                  </motion.div>
                )}

                {typeof document !== 'undefined' &&
                  createPortal(
                    <AnimatePresence>
                      {pendingAction && details && (
                        <ActionPreviewPanel
                          action={pendingAction}
                          nodeDetails={details}
                          headHash={headHash}
                          currentBranch={currentBranch}
                          mergeability={mergeability}
                          isCheckingMerge={isCheckingMerge}
                          pushStatus={pushStatus}
                          isCheckingPush={isCheckingPush}
                          onProceed={handleProceed}
                          onCancel={handleCancel}
                          existingBranches={localBranches}
                          onSwitchToInteractive={
                            pendingAction.kind === 'rebase'
                              ? () => {
                                  const ref = targetRef(details);
                                  openInteractiveRebaseModal(ref, details.label);
                                }
                              : undefined
                          }
                        />
                      )}
                    </AnimatePresence>,
                    document.body
                  )}
              </motion.div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
    </>
  );
}

const sectionVariants = {
  hidden: { opacity: 0, y: 12 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.3 } },
};

function getKindIcon(kind?: string): string {
  const icons: Record<string, string> = {
    commit: '●',
    branch: '⎇',
    'remote-branch': '☁',
    tag: '🏷',
    stash: '📦',
    'working-directory': '📂',
    'rebase-state': '⤴',
  };
  return icons[kind ?? ''] ?? '●';
}

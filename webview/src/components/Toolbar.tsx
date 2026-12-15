import { getTimeAgo, getCommitFullDate } from '../commit-display';
import { useVSCodeMessage } from '../hooks/useVSCodeMessage';
import { useCommitNavigation } from '../hooks/useCommitNavigation';
import type { CommitCard } from '../store/flow-graph';
import { translucent } from '../store/branch-colors';
import type { ExtensionToWebviewMessage } from '../types';
import { indexCommits } from '../store/commit-search';
import React, { useCallback, useState, useEffect, useRef, useMemo } from 'react';
import { useReactFlow } from '@xyflow/react';
import { motion, AnimatePresence } from 'framer-motion';
import { postMessage } from '../vscode';
import { useGraphStore } from '../store/graph.store';
import { SearchIcon, GlobeIcon, DeleteIcon, EditIcon, CopyIcon } from '../../../resources/icons';
import { PullModal, type PullOptions } from './PullModal';

function SearchCommitsIcon(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      {...props}
    >
      <path
        d="M11.7422 10.3439C12.5329 9.2673 13 7.9382 13 6.5C13 2.91015 10.0899 0 6.5 0C2.91015 0 0 2.91015 0 6.5C0 10.0899 2.91015 13 6.5 13C7.9385 13 9.268 12.5327 10.3448 11.7415L14.2929 15.6896C14.6834 16.0801 15.3166 16.0801 15.7071 15.6896C16.0976 15.2991 16.0976 14.6659 15.7071 14.2754L11.7422 10.3439ZM2 6.5C2 4.01472 4.01472 2 6.5 2C8.98528 2 11 4.01472 11 6.5C11 8.98528 8.98528 11 6.5 11C4.01472 11 2 8.98528 2 6.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

type Popup = 'legend' | 'remotes' | 'files' | 'commits' | 'rebase' | 'merge';
type FileResults = Extract<ExtensionToWebviewMessage, { type: 'file-search-results' }>;

function ToolbarComponent() {
  const reactFlow = useReactFlow();
  const {
    history,
    repositoryState,
    commitCount,
    branchCount,
    currentBranch,
    hasMore,
    showLostCommits,
    hasAgentSessions,
    showAgentSessions,
    lostSelection,
    toggleLostSelection,
    setShowLostCommits,
    showStashes,
    setShowStashes,
    branchColors,
    remotes,
    nodes,
    graphNodes,
    selectedNodeId,
  } = useGraphStore();

  const [popup, setPopup] = useState<Popup | null>(null);
  const toggle = useCallback((name: Popup) => setPopup(prev => prev === name ? null : name), []);
  const popupRef = useRef<HTMLDivElement>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<FileResults | null>(null);
  const [isSearching, setIsSearching] = useState(false);
  const [isConfirmingPurge, setIsConfirmingPurge] = useState<string | null>(null);
  const [isPurging, setIsPurging] = useState<string | null>(null);
  const [commitSearchQuery, setCommitSearchQuery] = useState('');
  const commitSearchInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const restore = useCallback((direction: 'undo' | 'redo') => {
    const current = useGraphStore.getState().history;
    if (current?.direction !== direction) return;
    useGraphStore.setState({ history: undefined });
    postMessage({ type: 'restore-action', direction, revision: current.revision });
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.altKey || !(event.ctrlKey || event.metaKey) ||
          event.key.toLowerCase() !== 'z' || !(event.target instanceof HTMLElement) ||
          !event.target.closest('.graph-container') ||
          event.target.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      const direction = event.shiftKey ? 'redo' : 'undo';
      if (history?.direction !== direction) return;
      event.preventDefault();
      restore(direction);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [history, restore]);

  const [isPullModalOpen, setIsPullModalOpen] = useState(false);

  const currentBranchColor = branchColors.find((b) => b.isCurrent)?.color ?? '#aaaaaa';

  useVSCodeMessage(msg => {
    switch (msg.type) {
      case 'file-search-results':
        setSearchResults(msg);
        setIsSearching(false);
        break;
      case 'file-purge-started':
        setIsConfirmingPurge(null);
        setIsPurging(msg.filePath);
        break;
      case 'file-purge-cancelled':
        setIsConfirmingPurge(null);
        break;
      case 'file-purge-result':
        setIsPurging(null);
        if (msg.success) setSearchResults(prev => prev?.filePath === msg.filePath ? { ...prev, commits: [] } : prev);
        break;
    }
  });

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !popupRef.current?.contains(event.target)) setPopup(null);
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPopup(null);
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'f') return;
      const target = event.target;
      if (target instanceof HTMLElement && target.matches('input, textarea') && target !== commitSearchInputRef.current) return;
      event.preventDefault();
      toggle('commits');
    };
    // React Flow stops propagation on the canvas.
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', keyDown);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', keyDown);
    };
  }, [toggle]);

  useEffect(() => {
    if (popup === 'files') searchInputRef.current?.focus();
    if (popup === 'commits') {
      commitSearchInputRef.current?.focus();
      commitSearchInputRef.current?.select();
    }
  }, [popup]);

  const handleFitView = useCallback(() => {
    reactFlow.fitView({ padding: 0.2, duration: 500 });
  }, [reactFlow]);

  const handleZoomIn = useCallback(() => {
    reactFlow.zoomIn({ duration: 300 });
  }, [reactFlow]);

  const handleZoomOut = useCallback(() => {
    reactFlow.zoomOut({ duration: 300 });
  }, [reactFlow]);

  const handleRefresh = useCallback(() => {
    postMessage({ type: 'refresh' });
  }, [postMessage]);

  const handlePull = useCallback(() => {
    setIsPullModalOpen(true);
  }, []);

  const handleExecutePull = useCallback(
    (options: PullOptions) => {
      postMessage({
        type: 'pull',
        remote: options.remote,
        branch: options.branch,
        pullAll: options.pullAll,
        rebase: options.rebase,
        autostash: options.autostash,
      });
    },
    []
  );

  const handleToggleLostCommits = useCallback(() => {
    const newValue = !showLostCommits;
    setShowLostCommits(newValue);
    postMessage({ type: 'toggle-lost-commits', enabled: newValue });
  }, [showLostCommits, setShowLostCommits]);

  const handleLoadMore = useCallback(() => {
    postMessage({ type: 'load-more' });
  }, []);

  const handleToggleStashes = useCallback(() => {
    setShowStashes(!showStashes);
  }, [showStashes, setShowStashes]);

  const handleEditRemoteUrl = useCallback(() => {
    setPopup(null);
    postMessage({ type: 'edit-remote-url' });
  }, []);

  const handleRemoveRemoteUrl = useCallback(() => {
    setPopup(null);
    postMessage({ type: 'remove-remote-url' });
  }, []);

  const handleCopyRemoteUrl = useCallback((url: string) => {
    navigator.clipboard.writeText(url);
    setPopup(null);
  }, []);

  const handleSearchSubmit = useCallback(() => {
    const query = searchQuery.trim();
    if (!query) return;
    setIsSearching(true);
    setSearchResults(null);
    postMessage({ type: 'search-file-in-history', filePath: query });
  }, [searchQuery]);

  const handlePurgeFile = useCallback((filePath: string) => {
    setIsConfirmingPurge(filePath);
    postMessage({ type: 'purge-file-from-history', filePath });
  }, []);

  const handleClearSearch = useCallback(() => {
    setSearchQuery('');
    setSearchResults(null);
    if (searchInputRef.current) {
      searchInputRef.current.focus();
    }
  }, []);

  const handleClearCommitSearch = useCallback(() => {
    setCommitSearchQuery('');
    if (commitSearchInputRef.current) {
      commitSearchInputRef.current.focus();
    }
  }, []);

  const { head: headCommitNode, recent: recentCommits, search } = useMemo(() => indexCommits(nodes), [nodes]);
  const commitSearchResults = useMemo(() => search(commitSearchQuery), [search, commitSearchQuery]);
  const handleSelectSearchCommit = useCommitNavigation();

  const renderCommitItem = useCallback(
    (c: CommitCard) => {
      const isSelected = selectedNodeId === c.hash;
      return (
        <div
          key={c.hash}
          className={`commit-search-item ${c.isHead ? 'is-head' : ''} ${isSelected ? 'selected' : ''}`}
          onClick={() => handleSelectSearchCommit(c.hash)}
          title={
            c.isHead
              ? `Current checked-out commit (HEAD: ${c.shortHash}). Click to view in graph`
              : `Click to view commit ${c.shortHash} in graph`
          }
        >
          <div className="commit-search-item-top">
            <div className="commit-search-item-left">
              <span
                className="commit-search-dot"
                style={{
                  backgroundColor: c.color,
                  boxShadow: `0 0 6px ${translucent(c.color, 53)}`,
                }}
              />
              <span className="commit-search-hash">{c.shortHash}</span>
              {c.isHead && (
                <span className="commit-search-badge head" title="Current checked-out commit (HEAD)">
                  ● HEAD
                </span>
              )}
              {c.tags.map((t) => {
                const isHighlighted =
                  commitSearchQuery.trim() &&
                  t.toLowerCase().includes(commitSearchQuery.trim().toLowerCase());
                return (
                  <span
                    key={t}
                    className={`commit-search-badge tag ${isHighlighted ? 'highlight' : ''}`}
                    title={`Tag: ${t}`}
                  >
                    🏷 {t}
                  </span>
                );
              })}
              {c.branches.slice(0, 2).map((b) => (
                <span key={b} className="commit-search-badge branch" title={`Branch: ${b}`}>
                  ⎇ {b}
                </span>
              ))}
              {c.branches.length > 2 && (
                <span
                  className="commit-search-badge branch-more"
                  title={c.branches.slice(2).join(', ')}
                >
                  +{c.branches.length - 2}
                </span>
              )}
            </div>
            <span className="commit-search-date" title={getCommitFullDate(c.timestamp)}>
              {getTimeAgo(c.timestamp)}
            </span>
          </div>
          <div className="commit-search-item-bottom">
            <span className="commit-search-msg" title={c.message}>
              {c.message}
            </span>
            {c.author && <span className="commit-search-author">{c.author}</span>}
          </div>
        </div>
      );
    },
    [selectedNodeId, handleSelectSearchCommit, commitSearchQuery]
  );

  const primaryRemote = remotes.find(r => r.name === 'origin') ?? remotes[0];
  const hasStashes = nodes.some(n => n.type === 'stash');
  const isRebasing = repositoryState === 'rebasing';
  const isMerging = repositoryState === 'merging';

  return (
    <>
      <div className="graph-toolbar">
        {isRebasing && (
          <div style={{ position: 'relative' }} ref={popup === 'rebase' ? popupRef : null}>
            <button
              className={`toolbar-button rebase-progress-btn ${popup === 'rebase' ? 'active' : ''}`}
              onClick={() => toggle('rebase')}
              title="Rebase is in progress. Click for options."
            >
              <span className="rebase-progress-dot" />
              Rebase in progress
              <span className="rebase-progress-chevron">{popup === 'rebase' ? '\u25B4' : '\u25BE'}</span>
            </button>

            <AnimatePresence>
              {popup === 'rebase' && (
                <motion.div
                  className="rebase-toolbar-dropdown"
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 4 }}
                  exit={{ opacity: 0, y: -5 }}
                  transition={{ duration: 0.15 }}
                >
                  <div
                    className="rebase-toolbar-dropdown-item"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'rebase-continue' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#x25BA;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Continue Rebase</div>
                      <div className="rebase-toolbar-dropdown-desc">Continue to the next step</div>
                    </div>
                  </div>
                  <div
                    className="rebase-toolbar-dropdown-item"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'rebase-skip' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#xBB;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Skip This Commit</div>
                      <div className="rebase-toolbar-dropdown-desc">Skip the current commit and move on</div>
                    </div>
                  </div>
                  <div
                    className="rebase-toolbar-dropdown-item danger"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'rebase-abort' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#x2715;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Abort Rebase</div>
                      <div className="rebase-toolbar-dropdown-desc">Cancel and restore original state</div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {isMerging && (
          <div style={{ position: 'relative' }} ref={popup === 'merge' ? popupRef : null}>
            <button
              className={`toolbar-button merge-progress-btn ${popup === 'merge' ? 'active' : ''}`}
              onClick={() => toggle('merge')}
              title="Merge is in progress. Click for options."
            >
              <span className="merge-progress-dot" />
              Merge in progress
              <span className="merge-progress-chevron">{popup === 'merge' ? '\u25B4' : '\u25BE'}</span>
            </button>

            <AnimatePresence>
              {popup === 'merge' && (
                <motion.div
                  className="rebase-toolbar-dropdown"
                  initial={{ opacity: 0, y: -5 }}
                  animate={{ opacity: 1, y: 4 }}
                  exit={{ opacity: 0, y: -5 }}
                  transition={{ duration: 0.15 }}
                >
                  <div
                    className="rebase-toolbar-dropdown-item"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'resolve-conflicts' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#x2699;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Resolve Conflicts</div>
                      <div className="rebase-toolbar-dropdown-desc">Open conflicted files in the editor</div>
                    </div>
                  </div>
                  <div
                    className="rebase-toolbar-dropdown-item"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'merge-continue' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#x25BA;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Complete Merge</div>
                      <div className="rebase-toolbar-dropdown-desc">Commit the resolved merge</div>
                    </div>
                  </div>
                  <div
                    className="rebase-toolbar-dropdown-item danger"
                    onClick={() => {
                      setPopup(null);
                      postMessage({ type: 'merge-abort' });
                    }}
                  >
                    <span className="rebase-toolbar-dropdown-icon">&#x2715;</span>
                    <div>
                      <div className="rebase-toolbar-dropdown-title">Abort Merge</div>
                      <div className="rebase-toolbar-dropdown-desc">Cancel and restore pre-merge state</div>
                    </div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        )}

        {hasStashes && (
          <button
            className="toolbar-button text-button"
            onClick={handleToggleStashes}
            title={showStashes ? 'Hide Stashes' : 'Show Stashes'}
            style={{ padding: '0 8px', fontSize: '12px', fontWeight: 'bold' }}
          >
            {showStashes ? 'Hide Stashes' : 'Show Stashes'}
          </button>
        )}

        <div ref={popup === 'commits' ? popupRef : null}>
          <button
            className={`toolbar-button ${popup === 'commits' ? 'active' : ''}`}
            onClick={() => toggle('commits')}
            title="Find Commits or Tags (Ctrl+F)"
            style={{ fontSize: '14px' }}
          >
            <SearchCommitsIcon style={{ width: '1.2em', height: '1.2em' }} />
          </button>

          <AnimatePresence>
            {popup === 'commits' && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
                style={{ transformOrigin: 'top right' }}
                className="commit-search-popup"
              >
                <div className="commit-search-header">
                  <span className="commit-search-title">
                    <SearchCommitsIcon style={{ width: '1.1em', height: '1.1em', marginRight: '6px' }} />
                    Find Commits &amp; Tags
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span className="commit-search-count">
                      {commitSearchQuery.trim()
                        ? `${commitSearchResults.length} ${commitSearchResults.length === 1 ? 'match' : 'matches'}`
                        : `${(headCommitNode ? 1 : 0) + recentCommits.length} commits`}
                    </span>
                    <button
                      className="commit-search-close-btn"
                      onClick={() => setPopup(null)}
                      title="Close (Esc)"
                    >
                      &#x2715;
                    </button>
                  </div>
                </div>

                <div className="commit-search-input-row">
                  <input
                    ref={commitSearchInputRef}
                    className="commit-search-input"
                    type="text"
                    placeholder="Search by message, hash, or tag (e.g. fix, v1.0, 73aadf1)"
                    value={commitSearchQuery}
                    onChange={(e) => setCommitSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        const target = commitSearchQuery.trim() ? commitSearchResults[0] : headCommitNode ?? recentCommits[0];
                        if (target) handleSelectSearchCommit(target.hash);
                      }
                      if (e.key === 'Escape') {
                        setPopup(null);
                      }
                      e.stopPropagation();
                    }}
                  />
                  <button
                    className="commit-search-clear-btn"
                    onClick={handleClearCommitSearch}
                    disabled={!commitSearchQuery}
                    title="Clear search"
                  >
                    &#x2715;
                  </button>
                </div>

                <div className="commit-search-results">
                  {commitSearchQuery.trim() ? (
                    commitSearchResults.length === 0 ? (
                      <div className="commit-search-empty">
                        No commits or tags found matching &ldquo;<strong>{commitSearchQuery}</strong>&rdquo;
                      </div>
                    ) : (
                      <div className="commit-search-list">
                        {commitSearchResults.map(renderCommitItem)}
                      </div>
                    )
                  ) : (
                    <>
                      {headCommitNode && (
                        <div className="commit-search-section">
                          <div className="commit-search-subheader head-subheader">
                            <span>Checked-Out Commit</span>
                          </div>
                          <div className="commit-search-list">
                            {renderCommitItem(headCommitNode)}
                          </div>
                        </div>
                      )}
                      <div className="commit-search-section">
                        <div className="commit-search-subheader">
                          <span>Recent Commits</span>
                        </div>
                        <div className="commit-search-list">
                          {recentCommits.length === 0 ? (
                            <div className="commit-search-empty">No recent commits</div>
                          ) : (
                            recentCommits.map(renderCommitItem)
                          )}
                        </div>
                      </div>
                    </>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div ref={popup === 'files' ? popupRef : null}>
          <button
            className={`toolbar-button ${popup === 'files' ? 'active' : ''}`}
            onClick={() => toggle('files')}
            title="Search File/Folder in History"
            style={{ fontSize: '14px' }}
          >
            <img src={SearchIcon} style={{ width: '1.5em', height: '1.5em' }} alt="Search" />
          </button>

          <AnimatePresence>
            {popup === 'files' && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
                style={{ transformOrigin: 'top right' }}
                className="file-search-popup"
              >
                <div className="file-search-header">
                  <span className="file-search-title">
                    <img src={SearchIcon} style={{ width: '1.5em', height: '1.5em', verticalAlign: 'middle', marginRight: '6px' }} alt="Search" />
                    Search File/Folder in History
                  </span>
                  <button
                    className="file-search-close-btn"
                    onClick={() => setPopup(null)}
                    title="Close (Esc)"
                  >
                    &#x2715;
                  </button>
                </div>
                <div className="file-search-input-row">
                  <input
                    ref={searchInputRef}
                    className="file-search-input"
                    type="text"
                    placeholder="e.g. .env, config/secrets.json"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSearchSubmit();
                      e.stopPropagation();
                    }}
                  />
                  <button
                    className="file-search-btn"
                    onClick={handleSearchSubmit}
                    disabled={isSearching || !searchQuery.trim()}
                    title={isSearching ? 'Searching...' : !searchQuery.trim() ? 'Enter a file/folder path to search' : 'Search for file/folder in history'}
                  >
                    {isSearching ? '...' : 'Search'}
                  </button>
                  <button
                    className="file-search-clear-btn"
                    onClick={handleClearSearch}
                    disabled={!searchQuery && !searchResults}
                    title="Clear input"
                  >
                    &#x2715;
                  </button>
                </div>

                {searchResults && (
                  <div className="file-search-results">
                    {searchResults.commits.length === 0 ? (
                      <div className="file-search-empty">
                        No commits found containing "<strong>{searchResults.filePath}</strong>"
                      </div>
                    ) : (
                      <>
                        <div className="file-search-results-header">
                          <span>
                            Found in <strong>{searchResults.commits.length}</strong> commit{searchResults.commits.length !== 1 ? 's' : ''}
                          </span>
                          <button
                            className="file-search-purge-btn danger"
                            onClick={() => handlePurgeFile(searchResults.filePath)}
                            disabled={isPurging !== null || isConfirmingPurge !== null}
                            title={isPurging !== null ? 'Purge in progress...' : isConfirmingPurge !== null ? 'Waiting for confirmation...' : 'Permanently remove this file/folder from all history'}
                          >
                            {isPurging === searchResults.filePath ? '⏳ Purging...' : 
                             isConfirmingPurge === searchResults.filePath ? '⏳ Confirming...' :
                             <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><img src={DeleteIcon} style={{ width: '1.5em', height: '1.5em' }} alt="Delete" /> Purge from History</span>}
                          </button>
                        </div>

                        <div className="file-search-commands">
                          <div className="file-search-commands-label">Commands</div>
                          <div className="file-search-commands-block">
                            <div className="file-search-command-line">
                              <span className="file-search-command-prompt">$</span>
                              <code>git log --all --pretty=format:"%H %h %s %an %aI" -- {searchResults.filePath}</code>
                            </div>
                          </div>
                        </div>

                        <div className="file-search-commit-list">
                          {searchResults.commits.map((c) => {
                            const loaded = graphNodes.has(c.hash);
                            const isSelected = selectedNodeId === c.hash;
                            return (
                              <button
                                key={c.hash}
                                disabled={!loaded}
                                className={`file-search-commit ${isSelected ? 'selected' : ''}`}
                                onClick={() => handleSelectSearchCommit(c.hash)}
                                title={loaded ? `Click to view commit ${c.shortHash} in graph` : 'Commit is outside the loaded graph'}
                              >
                                <span className="file-search-commit-hash">{c.shortHash}</span>
                                <span className="file-search-commit-msg" title={c.message}>{c.message}</span>
                                <span className="file-search-commit-author">{loaded ? c.author : 'Outside loaded graph'}</span>
                                <span className="file-search-commit-date">
                                  {new Date(c.date).toLocaleDateString()}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div style={{ position: 'relative' }} ref={popup === 'remotes' ? popupRef : null}>
          <button
            className="toolbar-button"
            onClick={() => toggle('remotes')}
            title="Remote URL Settings"
          >
            <img src={GlobeIcon} style={{ width: '1.2em', height: '1.2em' }} alt="Globe" />
          </button>
          
          <AnimatePresence>
            {popup === 'remotes' && (
              <motion.div
                initial={{ opacity: 0, y: -10, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
                className="toolbar-popover"
                style={{ top: '100%', right: 0, marginTop: '8px', minWidth: '300px', padding: '12px', display: 'flex', alignItems: 'center', gap: '12px' }}
              >
                <div style={{ fontSize: '16px', opacity: 0.8, display: 'flex', alignItems: 'center' }}><img src={GlobeIcon} style={{ width: '1.2em', height: '1.2em' }} alt="Globe" /></div>
                {primaryRemote ? (
                  <>
                    <a 
                      href={primaryRemote.fetchUrl} 
                      target="_blank" 
                      rel="noreferrer" 
                      style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', color: 'var(--branch-blue)', textDecoration: 'none' }}
                      title={primaryRemote.fetchUrl}
                    >
                      {primaryRemote.fetchUrl}
                    </a>
                    <button className="toolbar-button" style={{ padding: '4px' }} onClick={() => handleCopyRemoteUrl(primaryRemote.fetchUrl)} title="Copy URL"><img src={CopyIcon} style={{ width: '1.2em', height: '1.2em' }} alt="Copy" /></button>
                    <button className="toolbar-button" style={{ padding: '4px' }} onClick={handleEditRemoteUrl} title="Edit URL"><img src={EditIcon} style={{ width: '1.2em', height: '1.2em' }} alt="Edit" /></button>
                    <button className="toolbar-button" style={{ padding: '4px' }} onClick={handleRemoveRemoteUrl} title="Remove Remote">🔗<span style={{ position: 'absolute', transform: 'rotate(-45deg)', fontSize: '14px', pointerEvents: 'none' }}>/</span></button>
                  </>
                ) : (
                  <>
                    <span style={{ flex: 1, color: 'var(--text-secondary)' }}>No remote configured</span>
                    <button className="toolbar-button" style={{ padding: '4px' }} onClick={handleEditRemoteUrl} title="Add Remote">➕</button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="toolbar-separator" />
        <button
          className="toolbar-button"
          onClick={handleZoomIn}
          title="Zoom In"
        >
          +
        </button>
        <button
          className="toolbar-button"
          onClick={handleZoomOut}
          title="Zoom Out"
        >
          −
        </button>
        <button
          className="toolbar-button"
          onClick={handleFitView}
          title="Fit to View"
        >
          ⊡
        </button>
        <div className="toolbar-separator" />
        <button
          className="toolbar-button"
          onClick={handlePull}
          title="Pull from Remote"
        >
          ↓
        </button>
        <button
          className="toolbar-button"
          onClick={handleRefresh}
          title="Fetch from remote"
        >
          ⟳
        </button>
        {showLostCommits && (
          <div style={{ position: 'relative' }}>
            <button
              className="toolbar-button"
              title="Delete lost commits"
              aria-label="Delete lost commits"
              aria-expanded={!!lostSelection}
              onClick={toggleLostSelection}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
              </svg>
            </button>
            {lostSelection && (
              <div className="rebase-toolbar-dropdown lost-commit-menu">
                <strong>Delete lost commits</strong>
                <span>Click a striped commit to select it.<br />Ctrl/Cmd + click toggles multiple.</span>
                <button disabled={!lostSelection.size} onClick={() =>
                  postMessage({ type: 'delete-lost-commits', hashes: [...lostSelection] })}>
                  Delete selected ({lostSelection.size})
                </button>
                <button disabled={!nodes.some(n => n.data.isOrphaned)} onClick={() =>
                  postMessage({ type: 'delete-lost-commits', hashes: 'all' })}>
                  Delete all lost commits
                </button>
                <button onClick={toggleLostSelection}>Done</button>
              </div>
            )}
          </div>
        )}
        {!lostSelection && (
          <div className="history-controls" role="group" aria-label="Repository history">
            {(['undo', 'redo'] as const).map(direction => {
              const enabled = history?.direction === direction;
              const label = (direction === 'undo' ? 'Undo' : 'Redo') + (enabled ? ' ' + history.label : '');
              return (
                <button key={direction} className="toolbar-button" disabled={!enabled}
                  title={label} aria-label={label} onClick={() => restore(direction)}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path transform={direction === 'redo' ? 'translate(24 0) scale(-1 1)' : undefined}
                      d="M9 4 3 10l6 6M3 10h11a7 7 0 0 1 7 7v2" />
                  </svg>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="graph-status-bar glass">
        <div className="status-item" title={`Repository is ${repositoryState}`}>
          <div
            className="status-dot branch-color-dot"
            style={{
              backgroundColor: currentBranchColor,
              boxShadow: `0 0 6px ${translucent(currentBranchColor, 67)}`,
            }}
          />
          <span>
            {currentBranch ?? 'detached'}{' '}
            {repositoryState === 'dirty' && '✏️'}
            {repositoryState !== 'clean' && repositoryState !== 'dirty' && '⚠️'}
          </span>
        </div>
        <div className="status-item">
          <span>{commitCount} commits</span>
        </div>

        <div className="status-item clickable-branches-item" ref={popup === 'legend' ? popupRef : null}>
          <button
            className={`status-branches-btn ${popup === 'legend' ? 'active' : ''}`}
            onClick={() => toggle('legend')}
            title="Click to toggle branch color legend"
          >
            <span>{branchCount} branches</span>
            <span className="branches-chevron">{popup === 'legend' ? '▲' : '▼'}</span>
          </button>

          <AnimatePresence>
            {popup === 'legend' && (
              <motion.div
                className="branch-legend-popover"
                initial={{ opacity: 0, y: 8, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.95 }}
                transition={{ duration: 0.15, ease: 'easeOut' }}
              >
                <div className="popover-header">
                  <span className="popover-title">Branch Colors</span>
                  <span className="popover-count">{branchColors?.length ?? 0}</span>
                </div>
                <div className="popover-branch-list">
                  {branchColors && branchColors.length > 0 ? (
                    branchColors.map((b) => (
                      <div
                        key={b.name}
                        className={`popover-branch-item ${b.isCurrent ? 'current' : ''}`}
                      >
                        <span
                          className="popover-branch-dot"
                          style={{
                            backgroundColor: b.color,
                            boxShadow: `0 0 6px ${translucent(b.color, 67)}`,
                          }}
                        />
                        <span className="popover-branch-name" title={b.name}>
                          {b.name}
                        </span>
                        {b.isCurrent && <span className="popover-tag head">HEAD</span>}
                        {b.isRemote && <span className="popover-tag remote">Remote</span>}
                      </div>
                    ))
                  ) : (
                    <div className="popover-empty">No branches found</div>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="status-item toggle-item">
          <label
            className="toggle-label"
            title="Show orphaned commits (reflog) for time-travel recovery"
          >
            <input
              type="checkbox"
              checked={showLostCommits}
              onChange={handleToggleLostCommits}
            />
            <span>Show Lost Commits</span>
          </label>
        </div>
        {hasAgentSessions && (
          <div className="status-item toggle-item">
            <label className="toggle-label" title="Show agent checkpoints without including them in the commit total">
              <input
                type="checkbox"
                checked={showAgentSessions}
                onChange={event => postMessage({ type: 'toggle-agent-sessions', enabled: event.target.checked })}
              />
              <span>Show Agent Host Sessions</span>
            </label>
          </div>
        )}
        {hasMore && (
          <div className="status-item">
            <button className="load-more-btn" onClick={handleLoadMore}>
              Load More
            </button>
          </div>
        )}
      </div>

      <AnimatePresence>
        {isPurging && (
          <motion.div
            className="file-purge-loading"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <div className="file-purge-loading-container">
              <div className="morphing-spinner" />
              <div className="file-purge-status">Rewriting history...</div>
              <div className="file-search-commands-block">
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git fetch --all --prune</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git stash push -u -m "auto-stash before purge"</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git filter-branch --force --index-filter "git rm -r --cached --ignore-unmatch '{isPurging}'" --prune-empty --tag-name-filter cat -- --all</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git stash pop</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git reflog expire --expire=now --all</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git gc --prune=now --aggressive</code>
                </div>
                <div className="file-search-command-line">
                  <span className="file-search-command-prompt">$</span>
                  <code>git push --force &lt;remote&gt; &lt;rewritten-ref&gt;:refs/heads/&lt;branch&gt;  # for every branch</code>
                </div>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <PullModal
        isOpen={isPullModalOpen}
        onClose={() => setIsPullModalOpen(false)}
        onPull={handleExecutePull}
      />
    </>
  );
}

export const Toolbar = React.memo(ToolbarComponent);

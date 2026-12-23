import { COMMIT_CENTER_X } from '../layouts/dimensions';
import React, { useState, useCallback } from 'react';
import { Handle, Position } from '@xyflow/react';
import type { NodeProps } from '@xyflow/react';
import { motion } from 'framer-motion';
import { useGraphStore } from '../store/graph.store';
import type { CommitCard } from '../store/flow-graph';
import { translucent } from '../store/branch-colors';
import { getTimeAgo, getCommitGitHub } from '../commit-display';

function CommitNodeComponent({ id, data }: NodeProps) {
  const [showTooltip, setShowTooltip] = useState(false);
  const nodeData = data as unknown as CommitCard;
  const selected = useGraphStore(state => state.selectedNodeId === id || state.rebaseSelection.has(id));
  const validActionsCount = useGraphStore(state => selected ? state.validActions.length : 0);
  const marked = useGraphStore(state => state.lostSelection?.has(id));
  const githubContext = useGraphStore(state => state.githubContext);
  const legend = useGraphStore(state => state.branchColors);
  const { ciStatus, prs } = getCommitGitHub(githubContext, nodeData.hash, nodeData.branches);

  const handleMouseEnter = useCallback(() => setShowTooltip(true), []);
  const handleMouseLeave = useCallback(() => setShowTooltip(false), []);

  const timeAgo = getTimeAgo(nodeData.timestamp);

  return (
    <motion.div
      className={`commit-node ${marked ? 'marked-for-deletion' : ''} ${selected ? 'selected' : ''} ${nodeData.isOrphaned ? 'orphaned' : ''} ${nodeData.isHead ? 'is-head' : ''}`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
      layout
    >
      <Handle
        type="target"
        position={Position.Top}
        style={{
          background: 'transparent',
          border: 'none',
          width: 1,
          height: 1,
          left: COMMIT_CENTER_X,
        }}
      />

      <div
        className={`commit-circle ${nodeData.isHead ? 'is-head' : ''}`}
        style={{ backgroundColor: nodeData.color }}
      >
        {nodeData.shortHash.substring(0, 3)}
      </div>

      <div className="commit-content">
        <div className="commit-message">{nodeData.message}</div>
        <div className="commit-meta">
          <span className="commit-hash">{nodeData.shortHash}</span>
          <span className="commit-time">{timeAgo}</span>
          {validActionsCount > 0 && (
            <span className="commit-action-badge">
              {validActionsCount} action{validActionsCount !== 1 ? 's' : ''}
            </span>
          )}
        </div>

        {(ciStatus || prs.length > 0) && (
          <div className="github-badges">
            {ciStatus && (
              <span className={`github-badge ci-status ${ciStatus.state}`} title={ciStatus.description}>
                {ciStatus.state === 'success' ? '✔️' : ciStatus.state === 'failure' ? '❌' : '⏳'}
              </span>
            )}
            {prs.map(pr => (
              <span key={pr.number} className="github-badge pr" title={pr.title}>
                #{pr.number}
              </span>
            ))}
          </div>
        )}

        {(nodeData.branches.length > 0 || nodeData.tags.length > 0) && (
          <div className="branch-labels">
            {nodeData.branches.map((branch) => {
              const badge = legend.find(b => b.name === branch);
              const bColor = badge?.color ?? nodeData.color;
              const isCurrent = badge?.isCurrent;
              const isRemote = badge?.isRemote ?? true;
              return (
                <span
                  key={branch}
                  className={`branch-badge ${isCurrent ? 'current' : isRemote ? 'remote' : 'local'}`}
                  style={{
                    backgroundColor: translucent(bColor, 15),
                    color: bColor,
                    borderColor: translucent(bColor, 30),
                  }}
                >
                  <span className="branch-badge-icon">
                    {isRemote ? '☁' : '⎇'}
                  </span>
                  {branch}
                </span>
              );
            })}
            {nodeData.tags.map((tag) => (
              <span key={tag} className="tag-badge">
                <span className="tag-badge-icon">🏷</span>
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>

      <Handle
        type="source"
        position={Position.Bottom}
        style={{
          background: 'transparent',
          border: 'none',
          width: 1,
          height: 1,
          left: COMMIT_CENTER_X,
        }}
      />

      {showTooltip && (
        <div className="node-tooltip">
          <div className="tooltip-row">
            <span className="tooltip-label">Hash</span>
            <span className="tooltip-value mono">{nodeData.hash}</span>
          </div>
          <div className="tooltip-row">
            <span className="tooltip-label">Author</span>
            <span className="tooltip-value">{nodeData.author}</span>
          </div>
          <div className="tooltip-row">
            <span className="tooltip-label">Date</span>
            <span className="tooltip-value">
              {new Date(nodeData.timestamp * 1000).toLocaleString()}
            </span>
          </div>
          <div className="tooltip-separator" />
          <div className="tooltip-row">
            <span className="tooltip-label">Message</span>
            <span className="tooltip-value">{nodeData.message}</span>
          </div>
          {nodeData.parentHashes.length > 0 && (
            <div className="tooltip-row">
              <span className="tooltip-label">Parents</span>
              <span className="tooltip-value mono">
                {nodeData.parentHashes.map((h) => h.substring(0, 7)).join(', ')}
              </span>
            </div>
          )}
          {nodeData.branches.length > 0 && (
            <div className="tooltip-row">
              <span className="tooltip-label">Branches</span>
              <span className="tooltip-value">
                {nodeData.branches.join(', ')}
              </span>
            </div>
          )}
          {nodeData.tags.length > 0 && (
            <div className="tooltip-row">
              <span className="tooltip-label">Tags</span>
              <span className="tooltip-value">{nodeData.tags.join(', ')}</span>
            </div>
          )}
          {nodeData.isHead && (
            <>
              <div className="tooltip-separator" />
              <div className="tooltip-row">
                <span className="tooltip-value" style={{ color: 'var(--head-ring)' }}>
                  ● HEAD is here
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </motion.div>
  );
}

export const CommitNode = React.memo(CommitNodeComponent);

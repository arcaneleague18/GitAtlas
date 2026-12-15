import { useCallback, useMemo, useEffect } from 'react';
import {
  ReactFlow,
  Background,
  BackgroundVariant,
  MiniMap,
  Controls,
  useNodesState,
  useEdgesState,
  type Node,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { useGraphStore } from '../store/graph.store';
import { CommitNode } from './CommitNode';
import { WorkingDirectoryNode } from './WorkingDirectoryNode';
import { StashNode } from './StashNode';
import { Toolbar } from './Toolbar';
import { NodeInspector } from './NodeInspector';
import { DagreEdge } from './DagreEdge';

const nodeTypes = {
  commit: CommitNode,
  'working-directory': WorkingDirectoryNode,
  stash: StashNode,
};

const edgeTypes = {
  dagre: DagreEdge,
};

export function GraphView() {
  const {
    nodes: storeNodes,
    edges: storeEdges,
    isLoading,
    clickNode,
    closeInspector,
    commitCount,
    hasAgentSessions,
    theme,
    isInspectorOpen,
    previewState,
    showStashes,
  } = useGraphStore();

  const [nodes, setNodes, onNodesChange] = useNodesState(storeNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(storeEdges);

  useEffect(() => {
    let finalNodes = showStashes ? storeNodes : storeNodes.filter(node => node.type !== 'stash');
    if (previewState) {
      finalNodes = finalNodes.map((node) => {
        if (node.id === previewState.nodeId) {
          return {
            ...node,
            style: {
              ...node.style,
              filter: 'drop-shadow(0 0 12px var(--action-danger))',
              transform: 'scale(1.05)',
              transition: 'all 0.3s ease',
            },
          };
        }
        return {
          ...node,
          style: {
            ...node.style,
            opacity: 0.3,
            transition: 'all 0.3s ease',
          },
        };
      });
    }

    setNodes(finalNodes);
    setEdges(showStashes ? storeEdges : storeEdges.filter(edge => edge.className !== 'stash-edge'));
  }, [storeNodes, storeEdges, setNodes, setEdges, previewState, showStashes]);

  const onNodeClick = useCallback(
    (event: React.MouseEvent, node: Node) => clickNode(node.id, event.ctrlKey || event.metaKey),
    [clickNode]
  );

  const minimapNodeColor = useCallback(
    (node: { data?: Record<string, unknown> }) => {
      return (node.data?.color as string) ?? 'var(--minimap-node)';
    },
    []
  );

  const defaultEdgeOptions = useMemo(
    () => ({
      type: 'dagre' as const,
      style: { strokeWidth: 2 },
    }),
    []
  );

  if (isLoading) {
    return (
      <div className="graph-loading">
        <div className="graph-loading-spinner" />
        <span>Loading repository graph...</span>
      </div>
    );
  }

  if (commitCount === 0 && storeNodes.length === 0 && !hasAgentSessions) {
    return (
      <div className="graph-empty">
        <div className="graph-empty-icon">⎇</div>
        <div className="graph-empty-title">No commits yet</div>
        <div className="graph-empty-message">
          This repository has no commits and no changes. Add some files to get
          started.
        </div>
      </div>
    );
  }

  return (
    <div
      className={`graph-wrapper ${isInspectorOpen ? 'graph-with-inspector' : ''}`}
    >
      <div className="graph-container" tabIndex={-1}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onNodeClick={onNodeClick}
          onPaneClick={event => {
            event.currentTarget.closest<HTMLElement>('.graph-container')?.focus({ preventScroll: true });
            closeInspector();
          }}
          defaultEdgeOptions={defaultEdgeOptions}
          fitView
          fitViewOptions={{ padding: 0.15, maxZoom: 1.5 }}
          minZoom={0.05}
          maxZoom={3}
          onlyRenderVisibleElements
          nodesDraggable={false}
          nodesConnectable={false}
          elementsSelectable={true}
          panOnDrag
          zoomOnScroll
          zoomOnDoubleClick
          proOptions={{ hideAttribution: true }}
          className={`theme-${theme}`}
        >
          <Background
            variant={BackgroundVariant.Dots}
            gap={20}
            size={1}
            color="var(--border-muted)"
          />
          <MiniMap
            nodeColor={minimapNodeColor}
            maskColor="var(--minimap-mask)"
            style={{
              width: 160,
              height: 100,
            }}
            pannable
            zoomable
          />
          <Controls
            showInteractive={false}
            showZoom={false}
            showFitView={false}
            position="bottom-right"
          />
          <Toolbar />
        </ReactFlow>
      </div>
      <NodeInspector />
    </div>
  );
}

import { COMMIT_CENTER_X, CARD_HEIGHT } from '../layouts/dimensions';
import { Position, type Node, type Edge } from '@xyflow/react';
import type { CommitNodeData, SerializedGraph } from '../types';
import { assignBranchColors } from './branch-colors';

export type CommitCard = CommitNodeData & { color: string; isHead: boolean };

export function projectGraph(graph: SerializedGraph, palette: Map<string, string>) {
  const graphNodes = new Map(graph.nodes);
  const { legend, colorOf } = assignBranchColors(graph, graphNodes, palette);
  const nodes: Node[] = [];
  const edges: Edge[] = [];
  const position = { x: 0, y: 0 };

  for (const [id, { data, isHead }] of graph.nodes) {
    if (data.kind === 'commit') {
      nodes.push({ id, type: data.kind, position, data: { ...data, color: colorOf(id), isHead } satisfies CommitCard });
    }
  }
  const wd = graphNodes.get('working-directory');
  if (wd?.data.kind === 'working-directory') {
    const { staged, modified, untracked, conflicted } = wd.data;
    if (staged.length || modified.length || untracked.length || conflicted.length) {
      nodes.push({ id: wd.id, type: wd.kind, position, data: { ...wd.data } });
    }
  }
  for (const [id, { data }] of graph.nodes) {
    if (data.kind === 'stash') nodes.push({ id, type: data.kind, position, data: { ...data } });
  }

  for (const { id, source, target, kind } of graph.edges) {
    if (!graphNodes.has(target)) continue;
    if (kind === 'parent') {
      const child = graphNodes.get(source)?.data;
      if (child?.kind !== 'commit') continue;
      const isMerge = child.parentHashes.indexOf(target) > 0;
      edges.push({
        id, source, target, type: 'dagre', animated: isMerge, className: isMerge ? 'merge-edge' : '',
        style: {
          stroke: colorOf(isMerge ? target : source),
          strokeWidth: isMerge ? 1.5 : 2,
          opacity: isMerge ? 0.5 : 0.7,
        },
      });
    } else if (kind === 'stash-parent') {
      edges.push({
        id, source, target, type: 'dagre', animated: false, className: 'stash-edge',
        style: { stroke: colorOf(target), strokeWidth: 2, strokeDasharray: '4 4', opacity: 0.8 },
      });
    }
  }

  if (wd && nodes.some(n => n.id === wd.id) && graphNodes.has(graph.headHash)) {
    edges.push({
      id: 'wd->head', source: wd.id, target: graph.headHash, type: 'dagre', animated: true, className: 'wd-edge',
      style: { stroke: colorOf(graph.headHash), strokeWidth: 2, strokeDasharray: '6 4', opacity: 0.6 },
    });
  }
  return { nodes, edges, graphNodes, legend };
}

/**
 * React Flow force-mounts every node whose handle bounds are unknown, even
 * with onlyRenderVisibleElements. Seed large histories with measurement hints
 * so offscreen cards can stay unmounted. ResizeObserver replaces these hints
 * with actual dimensions as each card enters the viewport; CSS stays natural.
 */
export function seedInitialGeometry(nodes: Node[]): Node[] {
  if (nodes.length <= 1000) return nodes;
  return nodes.map(node => node.type !== 'commit' ? node : {
    ...node,
    measured: node.measured ?? { width: 320, height: CARD_HEIGHT },
    handles: [
      { type: 'target', position: Position.Top, x: COMMIT_CENTER_X, y: 0, width: 1, height: 1 },
      { type: 'source', position: Position.Bottom, x: COMMIT_CENTER_X, y: CARD_HEIGHT, width: 1, height: 1 },
    ],
  });
}

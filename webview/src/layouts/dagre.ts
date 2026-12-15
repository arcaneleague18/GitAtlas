import dagre from 'dagre';
import type { Node, Edge } from '@xyflow/react';

import { COMMIT_CENTER_X, CARD_HEIGHT, DEFAULT_NODE_SEP, DEFAULT_RANK_SEP } from './dimensions';

const EDGE_SEP = 20;

export interface LayoutOptions {
  nodeSep?: number;
  rankSep?: number;
}

export function computeLayout(nodes: Node[], edges: Edge[], options?: LayoutOptions): { nodes: Node[], edges: Edge[] } {
  if (nodes.length === 0) return { nodes: [], edges: [] };

  const nodeSep = options?.nodeSep ?? DEFAULT_NODE_SEP;
  const rankSep = options?.rankSep ?? DEFAULT_RANK_SEP;

  const g = new dagre.graphlib.Graph();
  g.setDefaultEdgeLabel(() => ({}));

  g.setGraph({
    rankdir: 'TB',
    nodesep: nodeSep,
    ranksep: rankSep,
    edgesep: EDGE_SEP,
    marginx: 40,
    marginy: 40,
  });

  for (const node of nodes) {
    g.setNode(node.id, {
      width: COMMIT_CENTER_X * 2,
      height: CARD_HEIGHT,
    });
  }

  for (const edge of edges) {
    if (g.hasNode(edge.source) && g.hasNode(edge.target)) {
      g.setEdge(edge.source, edge.target);
    }
  }

  dagre.layout(g);

  const layoutedNodes = nodes.map((node) => {
    const nodeWithPosition = g.node(node.id);
    if (!nodeWithPosition) return node;

    return {
      ...node,
      position: {
        x: nodeWithPosition.x - COMMIT_CENTER_X,
        y: nodeWithPosition.y - CARD_HEIGHT / 2,
      },
    };
  });

  const layoutedEdges = edges.map((edge) => {
    const dagreEdge = g.edge(edge.source, edge.target);
    if (!dagreEdge || !dagreEdge.points) return edge;

    const points = dagreEdge.points.map((p: { x: number, y: number }) => ({
      x: p.x,
      y: p.y
    }));

    return {
      ...edge,
      type: 'dagre',
      data: {
        ...edge.data,
        points,
      }
    };
  });

  return { nodes: layoutedNodes, edges: layoutedEdges };
}

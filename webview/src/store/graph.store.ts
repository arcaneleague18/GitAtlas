import { DEFAULT_NODE_SEP, DEFAULT_RANK_SEP } from '../layouts/dimensions';
import { create } from 'zustand';
import type { Node, Edge } from '@xyflow/react';
import { computeLayoutAsync } from '../layouts/async-layout';
import { postMessage } from '../vscode';
import type { LayoutOptions } from '../layouts/dagre';
import type {
  SerializedGraph,
  GraphNode,
  RepositoryState,
  NodeDetails,
  ValidAction,
  PreviewData,
  GitHubContext,
  RawRemote,
  RebaseProgress,
} from '../types';

import type { BranchLegendItem } from './branch-colors';
import { projectGraph, seedInitialGeometry } from './flow-graph';

export interface GraphStoreState {
  nodes: Node[];
  edges: Edge[];
  selectedNodeId: string | null;
  headHash: string;
  currentBranch: string | null;
  repositoryState: RepositoryState;
  rebaseProgress?: RebaseProgress;
  theme: 'dark' | 'light' | 'high-contrast';
  history?: SerializedGraph['history'];
  isLoading: boolean;
  commitCount: number;
  hasAgentSessions: boolean;
  showAgentSessions: boolean;
  branchCount: number;
  hasMore: boolean;
  showLostCommits: boolean;
  rebaseSelection: ReadonlySet<string>;
  lostSelection: ReadonlySet<string> | null;
  toggleLostSelection: () => void;
  clickNode: (nodeId: string, multi: boolean) => void;
  showStashes: boolean;
  branchColors: BranchLegendItem[];
  remotes: readonly RawRemote[];

  graphNodes: Map<string, GraphNode>;

  selectedNodeDetails: NodeDetails | null;
  validActions: ValidAction[];
  isInspectorOpen: boolean;

  previewState: PreviewData | null;

  githubContext: GitHubContext | null;

  nodeSpacing: number;
  rankSpacing: number;

  setGraph: (graph: SerializedGraph) => Promise<void>;
  focusNode: (nodeId: string, openInspector?: boolean) => void;
  selectNode: (nodeId: string) => void;
  setTheme: (theme: 'dark' | 'light' | 'high-contrast') => void;
  setLoading: (loading: boolean) => void;
  setNodeDetails: (details: NodeDetails) => void;
  setValidActions: (nodeId: string, actions: ValidAction[]) => void;
  closeInspector: () => void;
  setPreviewState: (preview: PreviewData | null) => void;
  setGithubContext: (context: GitHubContext) => void;
  setShowLostCommits: (show: boolean) => void;
  setShowStashes: (show: boolean) => void;
  setGraphSettings: (settings: { nodeSpacing: number; rankSpacing: number }) => void;
}

function isLost(nodes: ReadonlyMap<string, GraphNode>, id: string): boolean {
  const data = nodes.get(id)?.data;
  return data?.kind === 'commit' && data.isOrphaned;
}

function selection(nodeId: string | null, lostSelection: ReadonlySet<string> | null = null) {
  return {
    selectedNodeId: nodeId,
    isInspectorOpen: nodeId !== null,
    selectedNodeDetails: null,
    validActions: [],
    previewState: null,
    rebaseSelection: new Set<string>(),
    lostSelection,
  };
}

const palette = new Map<string, string>();
let layoutGeneration = 0;
let latestGraph: SerializedGraph | undefined;

export const useGraphStore = create<GraphStoreState>((set, get) => ({
  nodes: [],
  edges: [],
  ...selection(null),
  headHash: '',
  currentBranch: null,
  repositoryState: 'clean',
  rebaseProgress: undefined,
  theme: 'dark',
  isLoading: true,
  commitCount: 0,
  hasAgentSessions: false,
  showAgentSessions: false,
  branchCount: 0,
  hasMore: false,
  showLostCommits: false,
  showStashes: true,
  branchColors: [],
  remotes: [],
  graphNodes: new Map(),
  githubContext: null,
  nodeSpacing: DEFAULT_NODE_SEP,
  rankSpacing: DEFAULT_RANK_SEP,

  setGraph: async (graph: SerializedGraph) => {
    latestGraph = graph;
    const generation = ++layoutGeneration;
    try {
      const { graphNodes, legend, nodes, edges } = projectGraph(graph, palette);
      const layoutOptions: LayoutOptions = {
        nodeSep: get().nodeSpacing,
        rankSep: get().rankSpacing,
      };
      const { nodes: layoutedNodes, edges: layoutedEdges } = await computeLayoutAsync(nodes, edges, layoutOptions);
      if (generation !== layoutGeneration) return;

      const { lostSelection, selectedNodeId } = get();
      set({
        nodes: seedInitialGeometry(layoutedNodes),
        edges: layoutedEdges,
        ...(graph.headHash !== get().headHash || graph.currentBranch !== get().currentBranch
          ? { rebaseSelection: new Set<string>() } : {}),
        headHash: graph.headHash,
        currentBranch: graph.currentBranch,
        repositoryState: graph.state,
        rebaseProgress: graph.rebaseProgress,
        history: graph.history,
        isLoading: false,
        commitCount: graph.totalCommitCount,
        hasAgentSessions: graph.hasAgentSessions,
        showAgentSessions: graph.showAgentSessions,
        branchCount: legend.length,
        branchColors: legend,
        remotes: graph.remotes,
        hasMore: graph.hasMore,
        graphNodes,
        showLostCommits: graph.showLostCommits,
        lostSelection: lostSelection && graph.showLostCommits
          ? new Set([...lostSelection].filter(id => isLost(graphNodes, id)))
          : null,
        ...(selectedNodeId && !graphNodes.has(selectedNodeId) && selection(null)),
      });
    } catch (error) {
      if (generation !== layoutGeneration) return;
      set({ isLoading: false });
      postMessage({ type: 'layout-error', message: error instanceof Error ? error.message : String(error) });
    }
  },

  focusNode: (nodeId, openInspector = true) => {
    if (get().selectedNodeId !== nodeId || get().isInspectorOpen !== openInspector) {
      set({ ...selection(nodeId), isInspectorOpen: openInspector });
    }
  },

  selectNode: nodeId => {
    if (!get().graphNodes.has(nodeId)) return;
    get().focusNode(nodeId);
    postMessage({ type: 'node-selected', nodeId });
  },

  toggleLostSelection: () => {
    const { lostSelection, selectedNodeId, graphNodes } = get();
    const initial = selectedNodeId && isLost(graphNodes, selectedNodeId) ? [selectedNodeId] : [];
    set(selection(null, lostSelection ? null : new Set(initial)));
  },

  clickNode: (nodeId, multi) => {
    const { graphNodes, lostSelection, toggleLostSelection, selectNode } = get();
    if (isLost(graphNodes, nodeId) && (multi || lostSelection)) {
      if (!lostSelection) toggleLostSelection();
      const next = new Set(multi ? get().lostSelection : []);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      set(selection(null, next));
    } else if (multi && !lostSelection && graphNodes.get(nodeId)?.kind === 'commit') {
      const { selectedNodeId, rebaseSelection } = get();
      const next = new Set(rebaseSelection);
      if (selectedNodeId && graphNodes.get(selectedNodeId)?.kind === 'commit' && !isLost(graphNodes, selectedNodeId)) {
        next.add(selectedNodeId);
      }
      if (!next.delete(nodeId)) next.add(nodeId);
      set({ ...selection(null), rebaseSelection: next });
    } else if (!lostSelection) {
      selectNode(nodeId);
    }
  },

  setTheme: theme => set({ theme }),
  setLoading: isLoading => set({ isLoading }),

  setNodeDetails: details => {
    if (get().selectedNodeId === details.nodeId) set({ selectedNodeDetails: details });
  },

  setValidActions: (nodeId, validActions) => {
    if (get().selectedNodeId === nodeId) set({ validActions });
  },

  closeInspector: () => set(selection(null)),

  setPreviewState: (preview: PreviewData | null) => {
    set({ previewState: preview });
  },

  setGithubContext: (context: GitHubContext) => {
    set({ githubContext: context });
  },

  setShowLostCommits: (show: boolean) => {
    set({ showLostCommits: show, lostSelection: null });
  },

  setShowStashes: (show: boolean) => {
    set({ showStashes: show });
  },

  setGraphSettings: (settings: { nodeSpacing: number; rankSpacing: number }) => {
    const prev = get();
    if (prev.nodeSpacing === settings.nodeSpacing && prev.rankSpacing === settings.rankSpacing) return;
    set({ nodeSpacing: settings.nodeSpacing, rankSpacing: settings.rankSpacing });
    // Invalidate in-flight results and rebuild with the new spacing off-thread.
    if (latestGraph) get().setGraph(latestGraph);
  },
}));

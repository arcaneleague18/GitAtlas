import type { GraphNode, SerializedGraph } from '../types';

const BRANCH_COLORS = [
  '#58a6ff',
  '#3fb950',
  '#f0883e',
  '#bc8cff',
  '#d29922',
  '#ff7b72',
  '#22d3ee',
  '#f472b6',
  '#a3e635',
  '#818cf8',
  '#fb7185',
  '#34d399',
  '#e879f9',
  '#f59e0b',
  '#38bdf8',
  '#e11d48',
];


export function translucent(color: string, percent: number): string {
  return `color-mix(in srgb, ${color} ${percent}%, transparent)`;
}

export interface BranchLegendItem {
  name: string;
  color: string;
  isCurrent: boolean;
  isRemote: boolean;
}

function getHueFromColor(color: string): number {
  if (color.startsWith('hsl')) {
    const match = color.match(/hsl\(\s*(\d+)/);
    if (match) return parseInt(match[1]!, 10);
  }
  if (color.startsWith('#')) {
    const hex = color.slice(1);
    const r = parseInt(hex.substring(0, 2), 16) / 255;
    const g = parseInt(hex.substring(2, 4), 16) / 255;
    const b = parseInt(hex.substring(4, 6), 16) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    if (d === 0) return 0;
    let h = 0;
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
    return h;
  }
  return 0;
}

function generateNextUniqueColor(assignedColors: Set<string>): string {
  for (const c of BRANCH_COLORS) {
    if (!assignedColors.has(c)) {
      return c;
    }
  }

  // When predefined palette is exhausted, find the largest angular gap between existing hues
  // and place the next color at the exact midpoint of that gap.
  const existingHues = Array.from(assignedColors)
    .map(getHueFromColor)
    .sort((a, b) => a - b);

  if (existingHues.length === 0) {
    return BRANCH_COLORS[0]!;
  }

  let maxGap = 0;
  let bestMidpoint = (existingHues[0]! + 180) % 360;

  for (let i = 0; i < existingHues.length; i++) {
    const current = existingHues[i]!;
    const next = i === existingHues.length - 1 ? existingHues[0]! + 360 : existingHues[i + 1]!;
    const gap = next - current;
    if (gap > maxGap) {
      maxGap = gap;
      bestMidpoint = Math.round((current + gap / 2) % 360);
    }
  }

  let lightness = 65;
  if (bestMidpoint >= 40 && bestMidpoint <= 90) {
    lightness = 50;
  }

  return `hsl(${bestMidpoint}, 85%, ${lightness}%)`;
}

const primary = new Set(['main', 'master', 'trunk']);
const secondary = new Set(['develop', 'development', 'dev', 'release']);

function priority(name: string, remote: boolean): number {
  if (primary.has(name.toLowerCase())) return 0;
  if (secondary.has(name.toLowerCase())) return 1;
  return remote ? 3 : 2;
}

// Apply the same color to a remote and its local counterpart. A slash by
// itself cannot distinguish origin/main from a local feature/topic branch.
export function assignBranchColors(
  graph: SerializedGraph,
  nodes: ReadonlyMap<string, GraphNode>,
  palette: Map<string, string>,
) {
  const names = new Map<string, boolean>();
  if (graph.currentBranch) names.set(graph.currentBranch, false);
  for (const { data } of nodes.values()) {
    if (data.kind === 'branch') names.set(data.name, data.isRemote);
  }
  const branches = [...names].map(([name, isRemote]) => {
    const canonical = isRemote ? name.slice(name.indexOf('/') + 1) : name;
    return { name, isRemote, canonical, rank: priority(canonical, isRemote) };
  }).sort((a, b) => a.rank - b.rank || a.canonical.localeCompare(b.canonical) || a.name.localeCompare(b.name));

  // Keep surviving colors stable across checkouts and reuse slots from deleted branches.
  const active = new Set(branches.map(b => b.canonical));
  for (const key of palette.keys()) if (!active.has(key)) palette.delete(key);
  const used = new Set(palette.values());
  const legend: BranchLegendItem[] = [];
  const byName = new Map<string, { color: string; rank: number }>();
  for (const { name, canonical, isRemote, rank } of branches) {
    const color = palette.get(canonical) ?? generateNextUniqueColor(used);
    palette.set(canonical, color);
    used.add(color);
    byName.set(name, { color, rank });
    if (isRemote && names.get(canonical) === false) continue;
    legend.push({ name, color, isRemote, isCurrent: name === graph.currentBranch });
  }

  const tips: { hash: string; name: string; rank: number; timestamp: number }[] = [];
  function addTip(hash: string, name: string) {
    const data: GraphNode['data'] | undefined = nodes.get(hash)?.data;
    if (data?.kind !== 'commit') return;
    tips.push({ hash, name, rank: byName.get(name)?.rank ?? 2, timestamp: data.timestamp });
  }
  if (graph.headHash) addTip(graph.headHash, graph.currentBranch ?? 'HEAD');
  for (const edge of graph.edges) {
    if (edge.kind === 'branch-tip') addTip(edge.target, edge.label);
  }
  tips.sort((a, b) => a.rank - b.rank || b.timestamp - a.timestamp || a.name.localeCompare(b.name));

  // The first branch reaching a shared ancestor owns its first-parent chain.
  const colors = new Map<string, string>();
  for (const tip of tips) {
    if (colors.has(tip.hash)) continue;
    const color = byName.get(tip.name)?.color ?? generateNextUniqueColor(used);
    let hash: string | undefined = tip.hash;
    while (hash && !colors.has(hash)) {
      colors.set(hash, color);
      const data: GraphNode['data'] | undefined = nodes.get(hash)?.data;
      hash = data?.kind === 'commit' ? data.parentHashes[0] : undefined;
    }
  }

  return { legend, colorOf: (id: string) => colors.get(id) ?? BRANCH_COLORS[0]! };
}

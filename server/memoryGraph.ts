import fs from 'node:fs';
import path from 'node:path';
import {
  createEmptyHybridGraph,
  upsertTemporalEdge,
  upsertTemporalNode,
} from '../src/lib/hybridMemory';
import type {
  DreamAction,
  HybridMemorySnapshot,
  TemporalEdgeRelation,
  TemporalNodeKind,
  TemporalNodeState,
} from '../src/types';
import { AGENT_DATA_DIR, WORKSPACE_DIR, ensureDirectories, listMemories } from './storage';

const GRAPH_FILE = path.join(AGENT_DATA_DIR, 'memory-graph.json');

// Async mutex chain to serialize concurrent graph writes cleanly
let writeQueue: Promise<unknown> = Promise.resolve();
let activeAgentRuns = 0;
let lastActivityAt = Date.now();
let lastActivityRevision = 1;

export function recordSystemActivity(markChange = false): void {
  lastActivityAt = Date.now();
  if (markChange) {
    lastActivityRevision++;
  }
}

export function getActivityRevision(): number {
  return lastActivityRevision;
}

export function getIdleSeconds(): number {
  return Math.max(0, Math.round((Date.now() - lastActivityAt) / 1000));
}

export function enterAgentRun(): void {
  activeAgentRuns++;
  recordSystemActivity(true);
}

export function leaveAgentRun(): void {
  activeAgentRuns = Math.max(0, activeAgentRuns - 1);
  recordSystemActivity(true);
}

export function getActiveAgentRuns(): number {
  return activeAgentRuns;
}

function listWorkspaceFilesFlat(dir = WORKSPACE_DIR, prefix = ''): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (out.length < 150) {
        out.push(...listWorkspaceFilesFlat(path.join(dir, entry.name), rel));
      }
    } else {
      out.push(rel);
    }
    if (out.length >= 150) break;
  }
  return out;
}

export function listWorkspaceArtifactNames(): string[] {
  return listWorkspaceFilesFlat();
}

function buildSeededHybridGraph(): HybridMemorySnapshot {
  const nowIso = new Date().toISOString();
  let g = createEmptyHybridGraph(nowIso);

  g = upsertTemporalNode(g, {
    key: 'arquitectura_memoria_hibrida',
    label: 'Memoria Híbrida (Grafo Temporal + Dreaming)',
    kind: 'capability',
    summary:
      'Grafo Temporal bitemporal con control de concurrencia optimista (expectedVersion) acoplado a un motor de Consolidación en Segundo Plano (Dreaming) que analiza inactividad y genera acciones continuables por cualquier agente.',
    state: 'active',
    ownerAgent: 'sistema',
    importance: 1.0,
    tags: ['memoria', 'grafo-temporal', 'dreaming', 'handoff'],
    nowIso,
  }).graph;

  g = upsertTemporalNode(g, {
    key: 'capacidad_web_e_instalacion',
    label: 'Búsqueda Web MCP + Instalación CLI',
    kind: 'capability',
    summary:
      'El servidor MCP drive_sys_mcp expone web_search y http_fetch para investigar habilidades, librerías o programas en internet e instalarlos con run_bash.',
    state: 'active',
    ownerAgent: 'sistema',
    importance: 0.92,
    tags: ['mcp', 'web_search', 'bash', 'skills'],
    nowIso,
  }).graph;

  g = upsertTemporalNode(g, {
    key: 'capacidad_voz_en_off_tts',
    label: 'Síntesis de Voz en Off (Gemini TTS)',
    kind: 'capability',
    summary:
      'Generador servidor generate_voiceover_tts con gemini-3.8-flash-lite-tts y limpieza ffmpeg (silenceremove + loudnorm) para locución documental en español.',
    state: 'active',
    ownerAgent: 'sistema',
    importance: 0.94,
    tags: ['tts', 'audio', 'voz_en_off', 'ffmpeg'],
    nowIso,
  }).graph;

  g = upsertTemporalNode(g, {
    key: 'video_ebola_celular_48s',
    label: 'Short 9:16 Ébola y Batalla Celular (48s)',
    kind: 'artifact',
    summary:
      'Motor procedural C++17 (kz_render.cpp) + Python (kz_engine_apertura.py) en 8 escenas 1080x1920 con paleta #1C0720/#4BBED1/#D44509/#FAB314/#FF4B4B y Safe Zones YouTube Shorts.',
    state: 'active',
    ownerAgent: 'sistema',
    importance: 0.96,
    tags: ['ebola', 'video', '3d', 'voz_en_off'],
    metadata: { expectedFile: 'video_ebola_celular/video_ebola_48s.mp4' },
    nowIso,
  }).graph;

  g = upsertTemporalEdge(g, {
    fromKeyOrId: 'capacidad_voz_en_off_tts',
    toKeyOrId: 'video_ebola_celular_48s',
    relation: 'produces',
    weight: 0.95,
    note: 'Aporta locución española sincronizada a las 8 escenas del Short.',
    actor: 'sistema',
    nowIso,
  }).graph;

  g = upsertTemporalEdge(g, {
    fromKeyOrId: 'arquitectura_memoria_hibrida',
    toKeyOrId: 'video_ebola_celular_48s',
    relation: 'related_to',
    weight: 0.85,
    note: 'Conserva contexto temporal y handoff entre agentes.',
    actor: 'sistema',
    nowIso,
  }).graph;

  g = upsertTemporalEdge(g, {
    fromKeyOrId: 'capacidad_web_e_instalacion',
    toKeyOrId: 'capacidad_voz_en_off_tts',
    relation: 'related_to',
    weight: 0.78,
    note: 'Permite investigar e instalar herramientas multimedia o de síntesis.',
    actor: 'sistema',
    nowIso,
  }).graph;

  return g;
}

export function readHybridGraph(): HybridMemorySnapshot {
  ensureDirectories();
  if (!fs.existsSync(GRAPH_FILE)) {
    const seeded = buildSeededHybridGraph();
    fs.writeFileSync(GRAPH_FILE, JSON.stringify(seeded, null, 2), 'utf-8');
    return seeded;
  }
  try {
    const raw = fs.readFileSync(GRAPH_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as HybridMemorySnapshot;
    if (!parsed || !Array.isArray(parsed.nodes)) {
      throw new Error('Formato inválido');
    }
    return parsed;
  } catch {
    const seeded = buildSeededHybridGraph();
    fs.writeFileSync(GRAPH_FILE, JSON.stringify(seeded, null, 2), 'utf-8');
    return seeded;
  }
}

export function writeHybridGraphAtomic(snapshot: HybridMemorySnapshot): HybridMemorySnapshot {
  ensureDirectories();
  const tmpFile = `${GRAPH_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(snapshot, null, 2), 'utf-8');
  fs.renameSync(tmpFile, GRAPH_FILE);
  return snapshot;
}

export function runExclusiveGraphMutation<T>(
  fn: (current: HybridMemorySnapshot) => { next: HybridMemorySnapshot; result: T } | Promise<{ next: HybridMemorySnapshot; result: T }>
): Promise<T> {
  const run = writeQueue.then(async () => {
    const current = readHybridGraph();
    const { next, result } = await fn(current);
    writeHybridGraphAtomic(next);
    return result;
  });
  writeQueue = run.catch(() => undefined);
  return run;
}

export async function mutateTemporalNode(input: {
  key: string;
  label?: string;
  kind?: TemporalNodeKind;
  summary: string;
  state?: TemporalNodeState;
  ownerAgent?: string;
  importance?: number;
  tags?: string[];
  metadata?: Record<string, unknown>;
  expectedVersion?: number;
}) {
  recordSystemActivity(true);
  return runExclusiveGraphMutation((current) => {
    const res = upsertTemporalNode(current, input);
    return { next: res.graph, result: res.node };
  });
}

export async function mutateTemporalEdge(input: {
  fromKeyOrId: string;
  toKeyOrId: string;
  relation: TemporalEdgeRelation;
  weight?: number;
  note?: string;
  actor?: string;
}) {
  recordSystemActivity(true);
  return runExclusiveGraphMutation((current) => {
    const res = upsertTemporalEdge(current, input);
    return { next: res.graph, result: res.edge };
  });
}

export async function updateDreamActionStatus(
  actionId: string,
  status: DreamAction['status']
): Promise<HybridMemorySnapshot> {
  recordSystemActivity(false);
  return runExclusiveGraphMutation((current) => {
    const nowIso = new Date().toISOString();
    const next: HybridMemorySnapshot = {
      ...current,
      version: current.version + 1,
      updatedAt: nowIso,
      dreamActions: current.dreamActions.map((a) =>
        a.id === actionId ? { ...a, status, updatedAt: nowIso } : a
      ),
    };
    return { next, result: next };
  });
}

export function syncLegacyMemoryToGraph(input: {
  key: string;
  category: string;
  content: string;
  tags: string[];
  source: string;
}): Promise<void> {
  return mutateTemporalNode({
    key: input.key,
    label: input.key,
    kind: input.category.toLowerCase().includes('sistema') ? 'capability' : 'fact',
    summary: input.content.slice(0, 260),
    state: 'active',
    ownerAgent: input.source,
    tags: input.tags,
  }).then(() => undefined);
}

export function getMemoriesAndWorkspaceContext() {
  return {
    memories: listMemories(),
    workspaceFiles: listWorkspaceArtifactNames(),
  };
}

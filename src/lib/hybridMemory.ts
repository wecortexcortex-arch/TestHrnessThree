import crypto from 'node:crypto';
import type {
  DreamAction,
  DreamCycleLog,
  HybridMemorySnapshot,
  MemoryEntry,
  TemporalEdge,
  TemporalEdgeRelation,
  TemporalEvent,
  TemporalNode,
  TemporalNodeKind,
  TemporalNodeState,
} from '../types';

export class TemporalConcurrencyError extends Error {
  constructor(
    public readonly key: string,
    public readonly expectedVersion: number,
    public readonly actualVersion: number
  ) {
    super(
      `Conflicto de concurrencia en nodo "${key}": se esperaba versión v${expectedVersion}, pero la versión actual es v${actualVersion}.`
    );
    this.name = 'TemporalConcurrencyError';
  }
}

export function createEmptyHybridGraph(nowIso = new Date().toISOString()): HybridMemorySnapshot {
  return {
    version: 1,
    updatedAt: nowIso,
    nodes: [],
    edges: [],
    events: [],
    dreamActions: [],
    dreamLogs: [],
  };
}

function appendEvent(
  graph: HybridMemorySnapshot,
  evt: Omit<TemporalEvent, 'id'>
): TemporalEvent[] {
  const next = [{ id: crypto.randomUUID(), ...evt }, ...graph.events];
  return next.slice(0, 100);
}

export function upsertTemporalNode(
  graph: HybridMemorySnapshot,
  input: {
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
    nowIso?: string;
  }
): { graph: HybridMemorySnapshot; node: TemporalNode; created: boolean } {
  const nowIso = input.nowIso || new Date().toISOString();
  const cleanKey = input.key.trim();
  if (!cleanKey) {
    throw new Error('La clave del nodo temporal es obligatoria.');
  }

  const activeIdx = graph.nodes.findIndex(
    (n) => n.key.toLowerCase() === cleanKey.toLowerCase() && n.validTo === null
  );

  if (activeIdx >= 0) {
    const prev = graph.nodes[activeIdx];
    if (
      typeof input.expectedVersion === 'number' &&
      input.expectedVersion !== prev.version
    ) {
      throw new TemporalConcurrencyError(cleanKey, input.expectedVersion, prev.version);
    }

    const nextState = input.state ?? prev.state;
    const stateChanged = nextState !== prev.state;
    const updatedNode: TemporalNode = {
      ...prev,
      label: input.label?.trim() || prev.label,
      kind: input.kind ?? prev.kind,
      summary: input.summary.trim() || prev.summary,
      state: nextState,
      version: prev.version + 1,
      ownerAgent: input.ownerAgent?.trim() || prev.ownerAgent,
      importance:
        typeof input.importance === 'number'
          ? Math.max(0, Math.min(1, input.importance))
          : prev.importance,
      accessCount: prev.accessCount + 1,
      lastAccessedAt: nowIso,
      tags: input.tags ? Array.from(new Set(input.tags)) : prev.tags,
      metadata: input.metadata ? { ...prev.metadata, ...input.metadata } : prev.metadata,
    };

    const nextNodes = [...graph.nodes];
    nextNodes[activeIdx] = updatedNode;

    const nextGraph: HybridMemorySnapshot = {
      ...graph,
      version: graph.version + 1,
      updatedAt: nowIso,
      nodes: nextNodes,
      events: appendEvent(graph, {
        timestamp: nowIso,
        actor: updatedNode.ownerAgent,
        action: stateChanged ? 'supersede_node' : 'update_node',
        nodeId: updatedNode.id,
        summary: `${updatedNode.key} -> v${updatedNode.version} [${updatedNode.state}]: ${updatedNode.summary.slice(0, 90)}`,
      }),
    };

    return { graph: nextGraph, node: updatedNode, created: false };
  }

  if (typeof input.expectedVersion === 'number' && input.expectedVersion > 0) {
    throw new TemporalConcurrencyError(cleanKey, input.expectedVersion, 0);
  }

  const createdNode: TemporalNode = {
    id: crypto.randomUUID(),
    key: cleanKey,
    label: input.label?.trim() || cleanKey,
    kind: input.kind ?? 'fact',
    summary: input.summary.trim(),
    state: input.state ?? 'active',
    validFrom: nowIso,
    validTo: null,
    version: 1,
    ownerAgent: input.ownerAgent?.trim() || 'agente',
    importance:
      typeof input.importance === 'number'
        ? Math.max(0, Math.min(1, input.importance))
        : 0.7,
    accessCount: 1,
    lastAccessedAt: nowIso,
    tags: Array.from(new Set(input.tags ?? [])),
    metadata: input.metadata,
  };

  const nextGraph: HybridMemorySnapshot = {
    ...graph,
    version: graph.version + 1,
    updatedAt: nowIso,
    nodes: [createdNode, ...graph.nodes],
    events: appendEvent(graph, {
      timestamp: nowIso,
      actor: createdNode.ownerAgent,
      action: 'create_node',
      nodeId: createdNode.id,
      summary: `Nuevo nodo ${createdNode.key} [${createdNode.kind}/${createdNode.state}]`,
    }),
  };

  return { graph: nextGraph, node: createdNode, created: true };
}

export function upsertTemporalEdge(
  graph: HybridMemorySnapshot,
  input: {
    fromKeyOrId: string;
    toKeyOrId: string;
    relation: TemporalEdgeRelation;
    weight?: number;
    note?: string;
    actor?: string;
    nowIso?: string;
  }
): { graph: HybridMemorySnapshot; edge: TemporalEdge; created: boolean } {
  const nowIso = input.nowIso || new Date().toISOString();
  const findNode = (q: string) => {
    const norm = q.trim().toLowerCase();
    return graph.nodes.find(
      (n) =>
        n.validTo === null &&
        (n.id.toLowerCase() === norm || n.key.toLowerCase() === norm)
    );
  };

  const fromNode = findNode(input.fromKeyOrId);
  const toNode = findNode(input.toKeyOrId);
  if (!fromNode || !toNode) {
    throw new Error(
      `No se encontraron ambos nodos activos para la relación (${input.fromKeyOrId} -> ${input.toKeyOrId}).`
    );
  }
  if (fromNode.id === toNode.id) {
    throw new Error('Un nodo no puede enlazarse consigo mismo.');
  }

  const existingIdx = graph.edges.findIndex(
    (e) =>
      e.validTo === null &&
      e.fromNodeId === fromNode.id &&
      e.toNodeId === toNode.id &&
      e.relation === input.relation
  );

  if (existingIdx >= 0) {
    const updated: TemporalEdge = {
      ...graph.edges[existingIdx],
      weight:
        typeof input.weight === 'number'
          ? Math.max(0.1, Math.min(1, input.weight))
          : graph.edges[existingIdx].weight,
      note: input.note?.trim() || graph.edges[existingIdx].note,
    };
    const nextEdges = [...graph.edges];
    nextEdges[existingIdx] = updated;
    return {
      graph: {
        ...graph,
        version: graph.version + 1,
        updatedAt: nowIso,
        edges: nextEdges,
      },
      edge: updated,
      created: false,
    };
  }

  const createdEdge: TemporalEdge = {
    id: crypto.randomUUID(),
    fromNodeId: fromNode.id,
    toNodeId: toNode.id,
    relation: input.relation,
    weight:
      typeof input.weight === 'number' ? Math.max(0.1, Math.min(1, input.weight)) : 0.8,
    validFrom: nowIso,
    validTo: null,
    note: input.note?.trim(),
  };

  return {
    graph: {
      ...graph,
      version: graph.version + 1,
      updatedAt: nowIso,
      edges: [createdEdge, ...graph.edges],
      events: appendEvent(graph, {
        timestamp: nowIso,
        actor: input.actor || 'agente',
        action: 'create_edge',
        nodeId: fromNode.id,
        summary: `${fromNode.key} --${input.relation}--> ${toNode.key}`,
      }),
    },
    edge: createdEdge,
    created: true,
  };
}

/**
 * Deterministic subconscious ("Dreaming") pass run during system idle time.
 * Consolidates workspace artifacts vs graph nodes, links related nodes by shared domain tags,
 * and generates actionable next-step prompts for human or agent execution.
 */
export function runDeterministicDreamConsolidation(params: {
  graph: HybridMemorySnapshot;
  workspaceFiles: string[];
  memories: MemoryEntry[];
  trigger: 'idle' | 'manual';
  nowIso?: string;
}): {
  graph: HybridMemorySnapshot;
  log: DreamCycleLog;
} {
  const nowIso = params.nowIso || new Date().toISOString();
  let working = { ...params.graph };
  let nodesConsolidated = 0;
  let edgesCreated = 0;
  let actionsGenerated = 0;

  const normalizedFiles = params.workspaceFiles.map((f) => f.toLowerCase());
  const activeNodes = working.nodes.filter((n) => n.validTo === null);

  // 1) Sync legacy MemoryEntry items that are not yet represented as TemporalNodes
  for (const mem of params.memories.slice(0, 20)) {
    const exists = activeNodes.some(
      (n) => n.key.toLowerCase() === mem.key.toLowerCase()
    );
    if (!exists) {
      const res = upsertTemporalNode(working, {
        key: mem.key,
        label: mem.key,
        kind: mem.category.toLowerCase().includes('sistema') ? 'capability' : 'fact',
        summary: mem.content.slice(0, 240),
        state: 'active',
        ownerAgent: mem.source,
        tags: mem.tags,
        nowIso,
      });
      working = res.graph;
      nodesConsolidated++;
    }
  }

  // 2) Cross-link active nodes sharing meaningful domain tags
  const currentActive = working.nodes.filter((n) => n.validTo === null);
  for (let i = 0; i < currentActive.length; i++) {
    for (let j = i + 1; j < currentActive.length; j++) {
      const a = currentActive[i];
      const b = currentActive[j];
      const sharedTag = a.tags.find(
        (t) => t.length >= 3 && b.tags.some((bt) => bt.toLowerCase() === t.toLowerCase())
      );
      if (!sharedTag) continue;
      const alreadyLinked = working.edges.some(
        (e) =>
          e.validTo === null &&
          ((e.fromNodeId === a.id && e.toNodeId === b.id) ||
            (e.fromNodeId === b.id && e.toNodeId === a.id))
      );
      if (!alreadyLinked) {
        const edgeRes = upsertTemporalEdge(working, {
          fromKeyOrId: a.id,
          toKeyOrId: b.id,
          relation: 'related_to',
          weight: 0.65,
          note: `Vínculo subconsciente por etiqueta compartida "${sharedTag}"`,
          actor: 'dreaming-engine',
          nowIso,
        });
        working = edgeRes.graph;
        edgesCreated++;
      }
    }
  }

  // 3) Advance pending/blocked artifact tasks if files now exist in workspace
  for (const node of currentActive) {
    if (
      (node.state === 'pending' || node.state === 'active') &&
      node.kind === 'artifact' &&
      node.metadata &&
      typeof node.metadata.expectedFile === 'string'
    ) {
      const expected = node.metadata.expectedFile.toLowerCase();
      if (normalizedFiles.some((f) => f === expected || f.endsWith(`/${expected}`))) {
        const upd = upsertTemporalNode(working, {
          key: node.key,
          summary: `${node.summary} (Verificado en workspace: ${node.metadata.expectedFile})`,
          state: 'completed',
          ownerAgent: 'dreaming-engine',
          expectedVersion: node.version,
          nowIso,
        });
        working = upd.graph;
        nodesConsolidated++;
      }
    }
  }

  // 4) Propose Dream Actions when gaps or next-steps are detected
  const existingTitles = new Set(
    working.dreamActions
      .filter((a) => a.status === 'proposed')
      .map((a) => a.title.toLowerCase())
  );

  const enqueueAction = (action: Omit<DreamAction, 'id' | 'status' | 'createdAt' | 'updatedAt'>) => {
    if (existingTitles.has(action.title.toLowerCase())) return;
    existingTitles.add(action.title.toLowerCase());
    working = {
      ...working,
      dreamActions: [
        {
          id: crypto.randomUUID(),
          ...action,
          status: 'proposed' as const,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        ...working.dreamActions,
      ].slice(0, 20),
    };
    actionsGenerated++;
  };

  // Check for pending tasks in graph -> propose autonomous continuation
  const pendingTasks = working.nodes.filter(
    (n) => n.validTo === null && (n.state === 'pending' || n.state === 'blocked')
  );
  for (const task of pendingTasks.slice(0, 2)) {
    enqueueAction({
      title: `Continuar tarea pendiente: ${task.label}`,
      rationale: `El nodo temporal "${task.key}" (v${task.version}) sigue en estado "${task.state}". Un agente puede retomarlo con el contexto del grafo.`,
      suggestedPrompt: `Consulta la memoria híbrida para "${task.key}" (${task.summary}) y completa el siguiente paso pendiente verificando resultados reales en ./workspace.`,
      priority: task.state === 'blocked' ? 'alta' : 'media',
      targetNodeKey: task.key,
    });
  }

  // Check if video exists without clean Spanish narration track or if voiceover node is missing
  const hasVideo = normalizedFiles.some((f) => f.endsWith('.mp4'));
  const hasVoiceoverAsset = normalizedFiles.some(
    (f) => f.includes('voz_en_off') || f.includes('narration') || f.includes('voiceover')
  );
  if (hasVideo && !hasVoiceoverAsset) {
    enqueueAction({
      title: 'Generar e integrar voz en off al video del workspace',
      rationale:
        'Se detectó un archivo .mp4 en ./workspace sin pista separada de locución/voz en off verificada.',
      suggestedPrompt:
        'Usa generate_voiceover_tts para narrar en español las escenas del video actual en ./workspace, límpialo con clean_audio.sh y mézclalo con ffmpeg manteniendo la duración original.',
      priority: 'alta',
      targetNodeKey: 'video_ebola_celular_48s',
    });
  }

  // Check if web research skill can discover extra tools/skills
  const hasResearchNode = working.nodes.some(
    (n) => n.validTo === null && n.key === 'capacidad_web_e_instalacion'
  );
  if (hasResearchNode && working.dreamActions.filter((a) => a.status === 'proposed').length === 0) {
    enqueueAction({
      title: 'Consolidar resumen de arquitectura e investigar mejoras científicas',
      rationale:
        'El sistema permaneció inactivo con el proyecto base completado; el motor subconsciente sugiere investigar nuevas referencias visuales o herramientas CLI útiles.',
      suggestedPrompt:
        'Usa web_search para investigar técnicas recientes de síntesis de voz o renderizado procedural 2.5D en Python/C++ y guarda los hallazgos clave en el grafo temporal.',
      priority: 'baja',
      targetNodeKey: 'capacidad_web_e_instalacion',
    });
  }

  const log: DreamCycleLog = {
    id: crypto.randomUUID(),
    timestamp: nowIso,
    trigger: params.trigger,
    nodesConsolidated,
    edgesCreated,
    actionsGenerated,
    summary: `Ciclo ${params.trigger}: ${nodesConsolidated} nodo(s) consolidado(s), ${edgesCreated} enlace(s) nuevo(s), ${actionsGenerated} acción(es) propuesta(s).`,
  };

  working = {
    ...working,
    version: working.version + 1,
    updatedAt: nowIso,
    events: appendEvent(working, {
      timestamp: nowIso,
      actor: 'dreaming-engine',
      action: 'dream_cycle',
      summary: log.summary,
    }),
    dreamLogs: [log, ...working.dreamLogs].slice(0, 20),
  };

  return { graph: working, log };
}

/**
 * Formats a compact, token-budgeted Handoff & Temporal State Brief
 * so any Gemini or local LLM agent can immediately continue tasks cleanly.
 */
export function buildAgentHandoffBrief(
  graph: HybridMemorySnapshot,
  memories: MemoryEntry[],
  maxNodes = 8
): string {
  const activeNodes = graph.nodes
    .filter((n) => n.validTo === null && n.state !== 'archived')
    .sort((a, b) => b.importance - a.importance || b.version - a.version)
    .slice(0, maxNodes);

  const nodeLines = activeNodes.map(
    (n) =>
      `- [${n.kind}|${n.state}|v${n.version}] ${n.key} (${n.ownerAgent}): ${n.summary.slice(0, 130)}`
  );

  const nodeById = new Map(activeNodes.map((n) => [n.id, n]));
  const edgeLines = graph.edges
    .filter((e) => e.validTo === null && nodeById.has(e.fromNodeId) && nodeById.has(e.toNodeId))
    .slice(0, 6)
    .map((e) => {
      const from = nodeById.get(e.fromNodeId)!;
      const to = nodeById.get(e.toNodeId)!;
      return `- ${from.key} --${e.relation}--> ${to.key}`;
    });

  const proposedActions = graph.dreamActions
    .filter((a) => a.status === 'proposed')
    .slice(0, 3)
    .map((a) => `- [${a.priority}] ${a.title}: ${a.rationale.slice(0, 100)}`);

  const legacyFallback =
    nodeLines.length === 0 && memories.length > 0
      ? memories
          .slice(0, 6)
          .map((m) => `- [${m.category}] ${m.key}: ${m.content.slice(0, 120)}`)
      : [];

  return [
    `Grafo Temporal (${activeNodes.length} nodos activos, rev ${graph.version}):`,
    ...(nodeLines.length > 0 ? nodeLines : legacyFallback.length > 0 ? legacyFallback : ['- (sin nodos activos)']),
    ...(edgeLines.length > 0 ? ['Relaciones causales:', ...edgeLines] : []),
    ...(proposedActions.length > 0 ? ['Acciones sugeridas (Dreaming):', ...proposedActions] : []),
  ].join('\n');
}

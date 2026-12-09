import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeRoleExperienceLevel,
  promoteRoleToolMastery,
} from '../src/lib/cognitiveHarness';
import {
  buildAgentHandoffBrief,
  createEmptyHybridGraph,
  upsertTemporalEdge,
  upsertTemporalNode,
} from '../src/lib/hybridMemory';
import type {
  ChatMessage,
  HybridMemorySnapshot,
  LabEnterprise,
  LabIntelEntity,
  LabIntelEntityKind,
  LabIntelRelation,
  LabIntelRelationType,
  LabIsolatedMemoryState,
  LabRoleExpertiseRecord,
  MemoryEntry,
  OrgAgentRole,
  TemporalEdgeRelation,
  TemporalNodeKind,
  TemporalNodeState,
} from '../src/types';
import { buildHostEmbodimentManifest } from './hostEmbodiment';
import { AGENT_DATA_DIR, ensureDirectories } from './storage';

const LABS_ROOT_DIR = path.join(AGENT_DATA_DIR, 'labs');
let labStoreWriteQueue: Promise<unknown> = Promise.resolve();

function sanitizeLabId(labId: string): string {
  return (labId || 'default_lab').replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_lab';
}

export function getIsolatedLabDir(labId: string): string {
  ensureDirectories();
  const dir = path.join(LABS_ROOT_DIR, sanitizeLabId(labId));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function getPaths(labId: string) {
  const dir = getIsolatedLabDir(labId);
  return {
    dir,
    memoriesFile: path.join(dir, 'memories.json'),
    graphFile: path.join(dir, 'memory-graph.json'),
    intelFile: path.join(dir, 'intel.json'),
    chatFile: path.join(dir, 'chat.json'),
    roleExpertiseFile: path.join(dir, 'role-expertise.json'),
  };
}

function enqueueLabStoreWrite<T>(fn: () => Promise<T> | T): Promise<T> {
  const run = labStoreWriteQueue.then(() => fn());
  labStoreWriteQueue = run.catch(() => undefined);
  return run;
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID().slice(0, 5)}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

// ============================================================================
// 1. Isolated Key-Value Memories (.agent-data/labs/<labId>/memories.json)
// ============================================================================

export function listLabMemories(labId: string): MemoryEntry[] {
  const { memoriesFile } = getPaths(labId);
  if (!fs.existsSync(memoriesFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(memoriesFile, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as MemoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function getLabMemoryByKey(labId: string, key: string): MemoryEntry | undefined {
  const clean = key.trim().toLowerCase();
  return listLabMemories(labId).find((m) => m.key.toLowerCase() === clean);
}

export function upsertLabMemory(
  labId: string,
  input: {
    key: string;
    category?: string;
    content: string;
    tags?: string[];
    source?: 'usuario' | 'agente' | 'sistema';
  }
): MemoryEntry {
  const { memoriesFile } = getPaths(labId);
  const all = listLabMemories(labId);
  const cleanKey = input.key.trim();
  if (!cleanKey) {
    throw new Error('La clave (key) de memoria del laboratorio no puede estar vacía.');
  }
  const nowIso = new Date().toISOString();
  const idx = all.findIndex((m) => m.key.toLowerCase() === cleanKey.toLowerCase());
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => t.trim()).filter(Boolean)
    : [];

  if (idx >= 0) {
    const updated: MemoryEntry = {
      ...all[idx],
      key: cleanKey,
      category: (input.category || all[idx].category || 'laboratorio').trim(),
      content: input.content,
      tags: tags.length > 0 ? tags : all[idx].tags,
      source: input.source || all[idx].source,
      updatedAt: nowIso,
    };
    all[idx] = updated;
    writeJsonAtomic(memoriesFile, all);
    return updated;
  }

  const created: MemoryEntry = {
    id: crypto.randomUUID(),
    key: cleanKey,
    category: (input.category || 'laboratorio').trim(),
    content: input.content,
    tags,
    source: input.source || 'agente',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  all.unshift(created);
  writeJsonAtomic(memoriesFile, all);
  return created;
}

export function deleteLabMemory(labId: string, keyOrId: string): boolean {
  const { memoriesFile } = getPaths(labId);
  const all = listLabMemories(labId);
  const clean = keyOrId.trim().toLowerCase();
  const next = all.filter((m) => m.id !== keyOrId && m.key.toLowerCase() !== clean);
  if (next.length === all.length) return false;
  writeJsonAtomic(memoriesFile, next);
  return true;
}

// ============================================================================
// 2. Isolated Temporal Knowledge Graph (.agent-data/labs/<labId>/memory-graph.json)
// ============================================================================

export function readLabGraph(labId: string): HybridMemorySnapshot {
  const { graphFile } = getPaths(labId);
  if (!fs.existsSync(graphFile)) {
    const nowIso = new Date().toISOString();
    let g = createEmptyHybridGraph(nowIso);
    g = upsertTemporalNode(g, {
      key: `lab_memoria_aislada_${sanitizeLabId(labId)}`,
      label: 'Memoria Aislada del Laboratorio',
      kind: 'capability',
      summary:
        'Grafo temporal privado e independiente de Consola Agente. Almacena lógica de negocio, contactos verificados de fuentes/competencia y evolución de herramientas por rol.',
      state: 'active',
      ownerAgent: 'laboratorio',
      importance: 1.0,
      tags: ['aislado', 'laboratorio', 'crm', 'negocio'],
      nowIso,
    }).graph;
    writeJsonAtomic(graphFile, g);
    return g;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(graphFile, 'utf-8')) as HybridMemorySnapshot;
    if (parsed && Array.isArray(parsed.nodes)) return parsed;
  } catch {
    // rebuild below
  }
  const fresh = createEmptyHybridGraph();
  writeJsonAtomic(graphFile, fresh);
  return fresh;
}

export async function mutateLabGraphNode(
  labId: string,
  params: {
    key: string;
    label?: string;
    kind?: TemporalNodeKind;
    summary: string;
    state?: TemporalNodeState;
    ownerAgent?: string;
    importance?: number;
    tags?: string[];
    expectedVersion?: number;
  }
) {
  return enqueueLabStoreWrite(() => {
    const { graphFile } = getPaths(labId);
    const current = readLabGraph(labId);
    const { graph, node } = upsertTemporalNode(current, params);
    writeJsonAtomic(graphFile, graph);
    return node;
  });
}

export async function mutateLabGraphEdge(
  labId: string,
  params: {
    fromKeyOrId: string;
    toKeyOrId: string;
    relation: TemporalEdgeRelation;
    weight?: number;
    note?: string;
    actor?: string;
  }
) {
  return enqueueLabStoreWrite(() => {
    const { graphFile } = getPaths(labId);
    const current = readLabGraph(labId);
    const { graph, edge } = upsertTemporalEdge(current, params);
    writeJsonAtomic(graphFile, graph);
    return edge;
  });
}

export async function syncLabMemoryToGraph(
  labId: string,
  entry: {
    key: string;
    category: string;
    content: string;
    tags: string[];
    source: 'usuario' | 'agente' | 'sistema';
  }
): Promise<void> {
  await mutateLabGraphNode(labId, {
    key: entry.key,
    label: `${entry.category}: ${entry.key}`,
    kind: entry.category === 'tacito' || entry.category === 'insight' ? 'insight' : 'fact',
    summary: entry.content.slice(0, 420),
    state: 'active',
    ownerAgent: entry.source,
    tags: entry.tags,
    importance: 0.78,
  }).catch(() => undefined);
}

// ============================================================================
// 3. Verified CRM / Sources / Competitors & Relationships Store (intel.json)
// ============================================================================

interface LabIntelDiskPayload {
  entities: LabIntelEntity[];
  relations: LabIntelRelation[];
}

function readIntelRaw(labId: string): LabIntelDiskPayload {
  const { intelFile } = getPaths(labId);
  if (!fs.existsSync(intelFile)) {
    return { entities: [], relations: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(intelFile, 'utf-8')) as LabIntelDiskPayload;
    return {
      entities: Array.isArray(parsed?.entities) ? parsed.entities : [],
      relations: Array.isArray(parsed?.relations) ? parsed.relations : [],
    };
  } catch {
    return { entities: [], relations: [] };
  }
}

export function listLabIntel(labId: string): LabIntelDiskPayload {
  return readIntelRaw(labId);
}

function cleanVerifiedEmail(val?: string): string | undefined {
  const v = (val || '').trim();
  if (!v) return undefined;
  if (!/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(v)) return undefined;
  const domain = v.toLowerCase().split('@')[1] || '';
  if (domain === 'example.com' || domain === 'example.org' || domain === 'test.com') {
    return undefined;
  }
  return v;
}

function cleanVerifiedPhone(val?: string): string | undefined {
  const v = (val || '').trim();
  if (!v) return undefined;
  const digits = v.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 16) return undefined;
  if (/^0+$/.test(digits) || digits === '12345678' || digits === '123456789') return undefined;
  return v;
}

function computeVerifiedFields(entity: Partial<LabIntelEntity>): string[] {
  const fields: string[] = [];
  if (entity.name?.trim()) fields.push('name');
  if (entity.email) fields.push('email');
  if (entity.phone) fields.push('phone');
  if (entity.channelName?.trim()) fields.push('channelName');
  if (entity.subscribersCount?.trim()) fields.push('subscribersCount');
  if (entity.website?.trim()) fields.push('website');
  if (entity.socialHandle?.trim()) fields.push('socialHandle');
  if (entity.sourceUrl?.trim()) fields.push('sourceUrl');
  return fields;
}

export async function upsertLabIntelEntity(
  labId: string,
  input: {
    id?: string;
    kind: LabIntelEntityKind;
    name: string;
    roleOrCategory?: string;
    email?: string;
    phone?: string;
    channelName?: string;
    subscribersCount?: string;
    website?: string;
    socialHandle?: string;
    sourceUrl?: string;
    sourceTitle?: string;
    notes?: string;
  }
): Promise<LabIntelEntity> {
  const cleanName = (input.name || '').trim();
  if (!cleanName) {
    throw new Error('El nombre de la persona, creador, fuente o competidor es obligatorio.');
  }

  const email = cleanVerifiedEmail(input.email);
  const phone = cleanVerifiedPhone(input.phone);

  const saved = await enqueueLabStoreWrite(() => {
    const { intelFile } = getPaths(labId);
    const data = readIntelRaw(labId);
    const nowIso = new Date().toISOString();

    const existingIdx = input.id
      ? data.entities.findIndex((e) => e.id === input.id)
      : data.entities.findIndex(
          (e) =>
            e.kind === input.kind &&
            (e.name.toLowerCase() === cleanName.toLowerCase() ||
              (input.sourceUrl && e.sourceUrl === input.sourceUrl.trim()))
        );

    if (existingIdx >= 0) {
      const prev = data.entities[existingIdx];
      const merged: LabIntelEntity = {
        ...prev,
        kind: input.kind || prev.kind,
        name: cleanName,
        roleOrCategory: input.roleOrCategory?.trim() || prev.roleOrCategory,
        email: email ?? (input.email === '' ? undefined : prev.email),
        phone: phone ?? (input.phone === '' ? undefined : prev.phone),
        channelName: input.channelName?.trim() || prev.channelName,
        subscribersCount: input.subscribersCount?.trim() || prev.subscribersCount,
        website: input.website?.trim() || prev.website,
        socialHandle: input.socialHandle?.trim() || prev.socialHandle,
        sourceUrl: input.sourceUrl?.trim() || prev.sourceUrl,
        sourceTitle: input.sourceTitle?.trim() || prev.sourceTitle,
        notes: input.notes?.trim() || prev.notes,
        verifiedFields: [],
        updatedAt: nowIso,
      };
      merged.verifiedFields = computeVerifiedFields(merged);
      data.entities[existingIdx] = merged;
      writeJsonAtomic(intelFile, data);
      return merged;
    }

    const created: LabIntelEntity = {
      id: input.id || `ent_${crypto.randomUUID().slice(0, 8)}`,
      kind: input.kind,
      name: cleanName,
      ...(input.roleOrCategory?.trim() ? { roleOrCategory: input.roleOrCategory.trim() } : {}),
      ...(email ? { email } : {}),
      ...(phone ? { phone } : {}),
      ...(input.channelName?.trim() ? { channelName: input.channelName.trim() } : {}),
      ...(input.subscribersCount?.trim()
        ? { subscribersCount: input.subscribersCount.trim() }
        : {}),
      ...(input.website?.trim() ? { website: input.website.trim() } : {}),
      ...(input.socialHandle?.trim() ? { socialHandle: input.socialHandle.trim() } : {}),
      ...(input.sourceUrl?.trim() ? { sourceUrl: input.sourceUrl.trim() } : {}),
      ...(input.sourceTitle?.trim() ? { sourceTitle: input.sourceTitle.trim() } : {}),
      ...(input.notes?.trim() ? { notes: input.notes.trim() } : {}),
      verifiedFields: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    created.verifiedFields = computeVerifiedFields(created);
    data.entities.unshift(created);
    writeJsonAtomic(intelFile, data);
    return created;
  });

  // Sync verified entity node into Lab's isolated temporal graph
  const summaryParts = [
    `[${saved.kind}] ${saved.name}`,
    saved.email ? `Email: ${saved.email}` : '',
    saved.phone ? `Tel: ${saved.phone}` : '',
    saved.channelName ? `Canal: ${saved.channelName}` : '',
    saved.subscribersCount ? `Subs: ${saved.subscribersCount}` : '',
    saved.sourceUrl ? `Fuente: ${saved.sourceUrl}` : '',
  ].filter(Boolean);

  await mutateLabGraphNode(labId, {
    key: `intel_${saved.id}`,
    label: `${saved.name} (${saved.kind})`,
    kind: 'fact',
    summary: summaryParts.join(' · '),
    state: 'active',
    ownerAgent: 'crm_laboratorio',
    importance: 0.9,
    tags: ['crm', saved.kind, ...saved.verifiedFields],
  }).catch(() => undefined);

  return saved;
}

export async function deleteLabIntelEntity(labId: string, entityId: string): Promise<boolean> {
  return enqueueLabStoreWrite(() => {
    const { intelFile, graphFile } = getPaths(labId);
    const data = readIntelRaw(labId);
    const nextEntities = data.entities.filter((e) => e.id !== entityId);
    if (nextEntities.length === data.entities.length) return false;
    const nextRelations = data.relations.filter(
      (r) => r.fromEntityId !== entityId && r.toEntityId !== entityId
    );
    writeJsonAtomic(intelFile, { entities: nextEntities, relations: nextRelations });

    // Clean up corresponding node/edges from the Lab's isolated graph
    const graph = readLabGraph(labId);
    const targetKey = `intel_${entityId}`.toLowerCase();
    const removedNodeIds = new Set(
      graph.nodes
        .filter((n) => n.key.toLowerCase() === targetKey)
        .map((n) => n.id)
    );
    if (removedNodeIds.size > 0) {
      const nextNodes = graph.nodes.filter((n) => !removedNodeIds.has(n.id));
      const nextEdges = graph.edges.filter(
        (e) => !removedNodeIds.has(e.fromNodeId) && !removedNodeIds.has(e.toNodeId)
      );
      writeJsonAtomic(graphFile, {
        ...graph,
        updatedAt: new Date().toISOString(),
        nodes: nextNodes,
        edges: nextEdges,
      });
    }

    return true;
  });
}

export async function addLabIntelRelation(
  labId: string,
  input: {
    fromEntityId: string;
    toEntityId: string;
    relationType: LabIntelRelationType;
    evidenceUrl?: string;
    note?: string;
  }
): Promise<LabIntelRelation> {
  const relation = await enqueueLabStoreWrite(() => {
    const { intelFile } = getPaths(labId);
    const data = readIntelRaw(labId);
    const fromEnt = data.entities.find((e) => e.id === input.fromEntityId);
    const toEnt = data.entities.find((e) => e.id === input.toEntityId);
    if (!fromEnt || !toEnt) {
      throw new Error('Ambas entidades deben existir en el CRM del laboratorio para relacionarlas.');
    }
    const existing = data.relations.find(
      (r) =>
        r.fromEntityId === input.fromEntityId &&
        r.toEntityId === input.toEntityId &&
        r.relationType === input.relationType
    );
    if (existing) return existing;

    const created: LabIntelRelation = {
      id: `rel_${crypto.randomUUID().slice(0, 8)}`,
      fromEntityId: input.fromEntityId,
      toEntityId: input.toEntityId,
      relationType: input.relationType,
      ...(input.evidenceUrl?.trim() ? { evidenceUrl: input.evidenceUrl.trim() } : {}),
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      createdAt: new Date().toISOString(),
    };
    data.relations.unshift(created);
    writeJsonAtomic(intelFile, data);
    return created;
  });

  await mutateLabGraphEdge(labId, {
    fromKeyOrId: `intel_${input.fromEntityId}`,
    toKeyOrId: `intel_${input.toEntityId}`,
    relation: 'related_to',
    weight: 0.92,
    note: `${input.relationType}${input.note ? `: ${input.note}` : ''}`,
    actor: 'crm_laboratorio',
  }).catch(() => undefined);

  return relation;
}

// ============================================================================
// 4. Per-Role Accumulated Tool Mastery (.agent-data/labs/<labId>/role-expertise.json)
// ============================================================================

export function listLabRoleExpertise(labId: string): LabRoleExpertiseRecord[] {
  const { roleExpertiseFile } = getPaths(labId);
  if (!fs.existsSync(roleExpertiseFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(roleExpertiseFile, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as LabRoleExpertiseRecord[]) : [];
  } catch {
    return [];
  }
}

export async function recordLabRoleToolUsage(
  labId: string,
  role: Pick<OrgAgentRole, 'id' | 'name' | 'title' | 'employmentKind' | 'knownTools' | 'experiencePoints'>,
  toolName: string,
  succeeded: boolean,
  verifiedCommand?: string
): Promise<LabRoleExpertiseRecord> {
  return enqueueLabStoreWrite(() => {
    const { roleExpertiseFile } = getPaths(labId);
    const all = listLabRoleExpertise(labId);
    const nowIso = new Date().toISOString();
    const idx = all.findIndex((r) => r.roleId === role.id);

    const baseTools = idx >= 0 ? all[idx].knownTools : role.knownTools || [];
    const nextTools = promoteRoleToolMastery(baseTools, toolName, succeeded, verifiedCommand);
    const nextXp = (idx >= 0 ? all[idx].xp : role.experiencePoints || 1) + (succeeded ? 1 : 0);
    const nextLevel = computeRoleExperienceLevel(nextXp);

    const record: LabRoleExpertiseRecord = {
      roleId: role.id,
      roleName: role.name,
      roleTitle: role.title,
      employmentKind: role.employmentKind === 'temporal' ? 'temporal' : 'base',
      experienceLevel: nextLevel,
      xp: nextXp,
      knownTools: nextTools,
      updatedAt: nowIso,
    };

    if (idx >= 0) {
      all[idx] = record;
    } else {
      all.push(record);
    }
    writeJsonAtomic(roleExpertiseFile, all);
    return record;
  });
}

// ============================================================================
// 5. Independent Business Logic Chat History (.agent-data/labs/<labId>/chat.json)
// ============================================================================

export function getLabChatMessages(labId: string): ChatMessage[] {
  const { chatFile } = getPaths(labId);
  if (!fs.existsSync(chatFile)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(chatFile, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as ChatMessage[]) : [];
  } catch {
    return [];
  }
}

export async function appendLabChatMessage(
  labId: string,
  msg: ChatMessage
): Promise<ChatMessage[]> {
  return enqueueLabStoreWrite(() => {
    const { chatFile } = getPaths(labId);
    const current = getLabChatMessages(labId);
    const next = [...current, msg].slice(-120);
    writeJsonAtomic(chatFile, next);
    return next;
  });
}

export async function clearLabChatMessages(labId: string): Promise<ChatMessage[]> {
  return enqueueLabStoreWrite(() => {
    const { chatFile } = getPaths(labId);
    writeJsonAtomic(chatFile, []);
    return [];
  });
}

// ============================================================================
// 6. Full Isolated State + Prompt Context Builder (ZERO Global Coupling)
// ============================================================================

export function getLabIsolatedState(
  labId: string,
  orgChart?: OrgAgentRole[]
): LabIsolatedMemoryState {
  const memories = listLabMemories(labId);
  const graph = readLabGraph(labId);
  const intel = listLabIntel(labId);
  const roleExpertise = listLabRoleExpertise(labId);
  const chatMessages = getLabChatMessages(labId);

  // Merge orgChart roles if expertise list doesn't yet include them
  const expertiseMap = new Map(roleExpertise.map((r) => [r.roleId, r]));
  if (Array.isArray(orgChart)) {
    for (const r of orgChart) {
      if (!expertiseMap.has(r.id)) {
        expertiseMap.set(r.id, {
          roleId: r.id,
          roleName: r.name,
          roleTitle: r.title,
          employmentKind: r.employmentKind === 'temporal' ? 'temporal' : 'base',
          experienceLevel: r.experienceLevel || 'novato',
          xp: r.experiencePoints || 1,
          knownTools: r.knownTools || [],
          updatedAt: new Date().toISOString(),
        });
      }
    }
  }

  return {
    labId,
    memories,
    graph,
    intelEntities: intel.entities,
    intelRelations: intel.relations,
    roleExpertise: Array.from(expertiseMap.values()),
    chatMessages,
    updatedAt: graph.updatedAt || new Date().toISOString(),
  };
}

export function buildLabIsolatedPromptContext(labId: string, lab: LabEnterprise): string {
  const state = getLabIsolatedState(labId, lab.orgChart);
  const graphBrief = buildAgentHandoffBrief(state.graph, state.memories, 8);

  const entityById = new Map(state.intelEntities.map((e) => [e.id, e]));
  const crmLines = state.intelEntities.slice(0, 12).map((ent) => {
    const bits = [
      `[${ent.kind}] ${ent.name}`,
      ent.email ? `email=${ent.email}` : '',
      ent.phone ? `tel=${ent.phone}` : '',
      ent.channelName ? `canal=${ent.channelName}` : '',
      ent.subscribersCount ? `subs=${ent.subscribersCount}` : '',
      ent.sourceUrl ? `fuente=${ent.sourceUrl}` : '',
    ].filter(Boolean);
    return `- (${ent.id}) ${bits.join(' | ')}`;
  });

  const relLines = state.intelRelations.slice(0, 10).map((rel) => {
    const from = entityById.get(rel.fromEntityId)?.name || rel.fromEntityId;
    const to = entityById.get(rel.toEntityId)?.name || rel.toEntityId;
    return `- ${from} --[${rel.relationType}]--> ${to}${rel.note ? ` (${rel.note})` : ''}`;
  });

  const toolsLines = state.roleExpertise.slice(0, 8).map((re) => {
    const topTools = re.knownTools
      .slice(0, 5)
      .map((t) => `${t.name}(${t.masteryCount}x)`)
      .join(', ');
    return `- ${re.roleName} [${re.employmentKind}, ${re.experienceLevel}, ${re.xp}XP]: ${topTools || 'sin herramientas registradas'}`;
  });

  return [
    buildHostEmbodimentManifest({ compact: true }),
    `LABORATORIO AISLADO: "${lab.brand.name}" (id=${lab.id})`,
    `LÓGICA DE NEGOCIO: ${lab.brand.positioning} | Misión: ${lab.brand.mission}`,
    `MEMORIA Y GRAFO AISLADOS DEL LABORATORIO (100% separado de Consola Agente):\n${graphBrief || '(sin nodos previos)'}`,
    crmLines.length > 0
      ? `CRM DE PERSONAS, FUENTES, VIDEOS Y COMPETENCIA VERIFICADOS:\n${crmLines.join('\n')}`
      : `CRM DE FUENTES Y RELACIONES: (vacío aún — al investigar artículos/videos/competencia, extrae autor/canal/suscriptores y busca email/teléfono público real sin inventar datos).`,
    relLines.length > 0 ? `RELACIONES REGISTRADAS:\n${relLines.join('\n')}` : '',
    toolsLines.length > 0 ? `EXPERIENCIA Y HERRAMIENTAS ACUMULADAS POR ROL:\n${toolsLines.join('\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

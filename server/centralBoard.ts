import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildArtifactHandoffContract } from '../src/lib/cognitiveHarness';
import type {
  ArtifactHandoffContract,
  CentralBoardEvent,
  CentralBoardEventType,
  DelegationOrder,
} from '../src/types';
import { AGENT_DATA_DIR, WORKSPACE_DIR, ensureDirectories } from './storage';

const BOARD_DIR = path.join(AGENT_DATA_DIR, 'board');
const HANDOFFS_DIR = path.join(AGENT_DATA_DIR, 'handoffs');

function ensureBoardDirs(): void {
  ensureDirectories();
  fs.mkdirSync(BOARD_DIR, { recursive: true });
  fs.mkdirSync(HANDOFFS_DIR, { recursive: true });
}

function getBoardFile(labId: string): string {
  const safeId = labId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_lab';
  return path.join(BOARD_DIR, `${safeId}.jsonl`);
}

function getHandoffsFile(labId: string): string {
  const safeId = labId.replace(/[^a-zA-Z0-9_-]/g, '_') || 'default_lab';
  return path.join(HANDOFFS_DIR, `${safeId}.json`);
}

export function readBoardEvents(labId: string, limit = 120): CentralBoardEvent[] {
  ensureBoardDirs();
  const file = getBoardFile(labId);
  if (!fs.existsSync(file)) return [];
  const raw = fs.readFileSync(file, 'utf-8');
  const events: CentralBoardEvent[] = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      events.push(JSON.parse(trimmed) as CentralBoardEvent);
    } catch {
      // skip malformed line safely
    }
  }
  return events.slice(-limit).reverse();
}

export function appendBoardEvent(params: {
  labId: string;
  taskId?: string;
  type: CentralBoardEventType;
  roleId?: string;
  roleName?: string;
  summary: string;
  payload?: Record<string, unknown>;
}): CentralBoardEvent {
  ensureBoardDirs();
  const file = getBoardFile(params.labId);
  const existingCount = fs.existsSync(file)
    ? fs.readFileSync(file, 'utf-8').split('\n').filter((l) => l.trim()).length
    : 0;

  const event: CentralBoardEvent = {
    id: crypto.randomUUID(),
    seq: existingCount + 1,
    labId: params.labId,
    taskId: params.taskId,
    type: params.type,
    roleId: params.roleId,
    roleName: params.roleName,
    summary: params.summary.slice(0, 420),
    payload: params.payload,
    createdAt: new Date().toISOString(),
  };

  fs.appendFileSync(file, `${JSON.stringify(event)}\n`, 'utf-8');
  return event;
}

export function readHandoffInbox(labId: string): {
  contracts: ArtifactHandoffContract[];
  delegations: DelegationOrder[];
} {
  ensureBoardDirs();
  const file = getHandoffsFile(labId);
  if (!fs.existsSync(file)) {
    return { contracts: [], delegations: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8')) as {
      contracts?: ArtifactHandoffContract[];
      delegations?: DelegationOrder[];
    };
    return {
      contracts: Array.isArray(parsed.contracts) ? parsed.contracts : [],
      delegations: Array.isArray(parsed.delegations) ? parsed.delegations : [],
    };
  } catch {
    return { contracts: [], delegations: [] };
  }
}

function writeHandoffInbox(
  labId: string,
  data: { contracts: ArtifactHandoffContract[]; delegations: DelegationOrder[] }
): void {
  ensureBoardDirs();
  const file = getHandoffsFile(labId);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

export function recordArtifactHandoff(params: {
  labId: string;
  taskId: string;
  fromRoleId: string;
  fromRoleName: string;
  toRoleIds: string[];
  artifactPaths: string[];
}): ArtifactHandoffContract[] {
  const inbox = readHandoffInbox(params.labId);
  const created: ArtifactHandoffContract[] = [];

  for (const relPath of params.artifactPaths.slice(0, 4)) {
    const cleanRel = relPath.replace(/^\.\/?workspace\//i, '').replace(/^\/+/, '');
    const absPath = path.resolve(WORKSPACE_DIR, cleanRel);
    let sizeBytes = 0;
    let sha256 = 'missing';
    let preview = '';

    if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
      const buf = fs.readFileSync(absPath);
      sizeBytes = buf.length;
      sha256 = crypto.createHash('sha256').update(buf).digest('hex');
      if (!buf.subarray(0, Math.min(256, buf.length)).includes(0)) {
        preview = buf.toString('utf-8').slice(0, 1200);
      }
    }

    const contract = buildArtifactHandoffContract({
      id: crypto.randomUUID(),
      taskId: params.taskId,
      fromRoleId: params.fromRoleId,
      fromRoleName: params.fromRoleName,
      toRoleIds: params.toRoleIds,
      artifactPath: cleanRel,
      sizeBytes,
      sha256,
      rawContentPreview: preview,
    });

    created.push(contract);
    appendBoardEvent({
      labId: params.labId,
      taskId: params.taskId,
      type: 'artifact_handed_off',
      roleId: params.fromRoleId,
      roleName: params.fromRoleName,
      summary: `Entrega validada: ${cleanRel} (${sizeBytes} B, sha256:${sha256.slice(0, 10)})`,
      payload: { contractId: contract.id, schemaValid: contract.schemaValid },
    });
  }

  const merged = [...created, ...inbox.contracts].slice(0, 50);
  writeHandoffInbox(params.labId, {
    contracts: merged,
    delegations: inbox.delegations,
  });

  return created;
}

export function recordDelegationOrder(params: {
  labId: string;
  taskId?: string;
  fromRoleId: string;
  fromRoleName: string;
  targetRoleId: string;
  targetRoleTitle: string;
  reason: string;
  subtask: string;
  status?: DelegationOrder['status'];
}): DelegationOrder {
  const inbox = readHandoffInbox(params.labId);
  const order: DelegationOrder = {
    id: crypto.randomUUID(),
    taskId: params.taskId,
    fromRoleId: params.fromRoleId,
    fromRoleName: params.fromRoleName,
    targetRoleId: params.targetRoleId,
    targetRoleTitle: params.targetRoleTitle,
    reason: params.reason.slice(0, 260),
    subtask: params.subtask.slice(0, 320),
    status: params.status || 'pendiente',
    createdAt: new Date().toISOString(),
  };

  writeHandoffInbox(params.labId, {
    contracts: inbox.contracts,
    delegations: [order, ...inbox.delegations].slice(0, 40),
  });

  appendBoardEvent({
    labId: params.labId,
    taskId: params.taskId,
    type: 'delegation_escalated',
    roleId: params.fromRoleId,
    roleName: params.fromRoleName,
    summary: `Escalación formal al Cerebro -> ${params.targetRoleTitle}: ${params.reason.slice(0, 140)}`,
    payload: {
      orderId: order.id,
      targetRoleId: params.targetRoleId,
      subtask: order.subtask,
    },
  });

  return order;
}

export function getBoardSummary(labId: string): {
  totalEvents: number;
  activeHandoffs: number;
  securityBlocks: number;
  delegations: number;
  lastSeq: number;
} {
  const events = readBoardEvents(labId, 500);
  const inbox = readHandoffInbox(labId);
  return {
    totalEvents: events.length,
    activeHandoffs: inbox.contracts.length,
    securityBlocks: events.filter((e) => e.type === 'security_blocked').length,
    delegations: inbox.delegations.length,
    lastSeq: events[0]?.seq || 0,
  };
}

/**
 * Reconstructs the immutable task recovery context directly from the Central Board
 * so a brand-new stateless role instance can take over after a crash or failure.
 */
export function buildStatelessRecoverySnapshot(
  labId: string,
  taskId: string,
  targetRoleId: string
): {
  completedContracts: ArtifactHandoffContract[];
  priorEventsForTask: CentralBoardEvent[];
  recoveryBrief: string;
} {
  const allEvents = readBoardEvents(labId, 5000).filter((e) => e.taskId === taskId);
  const inbox = readHandoffInbox(labId);
  const taskContracts = inbox.contracts.filter((c) => c.taskId === taskId);

  const lines = [
    `RECONSTRUCCIÓN STATELESS DESDE TABLERO CENTRAL (taskId=${taskId}, puesto=${targetRoleId}):`,
    `- Eventos previos en ledger inmutable: ${allEvents.length}`,
    `- Contratos de artefactos verificados: ${taskContracts.length}`,
    ...taskContracts.slice(0, 5).map(
      (c) => `  · ${c.fromRoleName} entregó ${c.artifactPath} (${c.sizeBytes} B, válido=${c.schemaValid})`
    ),
  ];

  return {
    completedContracts: taskContracts,
    priorEventsForTask: allEvents,
    recoveryBrief: lines.join('\n'),
  };
}

import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'node:crypto';
import {
  runDeterministicDreamConsolidation,
  upsertTemporalNode,
} from '../src/lib/hybridMemory';
import type {
  DreamCycleLog,
  DreamEngineStatus,
  HybridMemorySnapshot,
} from '../src/types';
import {
  getActiveAgentRuns,
  getActivityRevision,
  getIdleSeconds,
  getMemoriesAndWorkspaceContext,
  readHybridGraph,
  runExclusiveGraphMutation,
} from './memoryGraph';

const IDLE_THRESHOLD_SECONDS = 25;
const CHECK_INTERVAL_MS = 20000;

let loopTimer: NodeJS.Timeout | null = null;
let isDreaming = false;
let lastDreamAt: string | null = null;
let lastDreamedRevision = 0;

function getAiIfConfigured(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function synthesizeSubconsciousInsightWithGemini(
  snapshot: HybridMemorySnapshot,
  workspaceFiles: string[]
): Promise<{
  insightTitle?: string;
  insightSummary?: string;
  proposedAction?: {
    title: string;
    rationale: string;
    suggestedPrompt: string;
    priority: 'alta' | 'media' | 'baja';
  };
} | null> {
  const ai = getAiIfConfigured();
  if (!ai) return null;

  const activeNodes = snapshot.nodes
    .filter((n) => n.validTo === null && n.state !== 'archived')
    .slice(0, 10)
    .map((n) => `- [${n.kind}|${n.state}|v${n.version}] ${n.key}: ${n.summary.slice(0, 120)}`)
    .join('\n');

  const filesText = workspaceFiles.slice(0, 20).join(', ') || '(vacío)';

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: [
        'Eres el motor subconsciente de consolidación ("Dreaming") de un agente autónomo.',
        'Analiza el estado actual del Grafo Temporal y los archivos reales en ./workspace.',
        'Genera 1 síntesis transversal útil para que cualquier agente futuro retome el trabajo sin perder contexto, y 1 acción siguiente concreta de alto valor.',
        `Nodos activos:\n${activeNodes}`,
        `Archivos en workspace: ${filesText}`,
      ].join('\n\n'),
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            insightTitle: { type: Type.STRING },
            insightSummary: { type: Type.STRING },
            proposedAction: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                rationale: { type: Type.STRING },
                suggestedPrompt: { type: Type.STRING },
                priority: { type: Type.STRING, enum: ['alta', 'media', 'baja'] },
              },
              required: ['title', 'rationale', 'suggestedPrompt', 'priority'],
            },
          },
          required: ['insightTitle', 'insightSummary', 'proposedAction'],
        },
      },
    });
    const raw = (response.text ?? '').trim();
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export async function triggerDreamCycle(
  trigger: 'idle' | 'manual' = 'manual'
): Promise<{ snapshot: HybridMemorySnapshot; log: DreamCycleLog }> {
  if (isDreaming) {
    const current = readHybridGraph();
    return {
      snapshot: current,
      log: current.dreamLogs[0] || {
        id: crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        trigger,
        nodesConsolidated: 0,
        edgesCreated: 0,
        actionsGenerated: 0,
        summary: 'Consolidación subconsciente ya en curso.',
      },
    };
  }

  isDreaming = true;
  try {
    const { memories, workspaceFiles } = getMemoriesAndWorkspaceContext();
    const preSnapshot = readHybridGraph();

    // Optional lightweight LLM insight if manual or new changes arrived since last dream
    const revChanged = getActivityRevision() !== lastDreamedRevision;
    const llmSynthesis =
      trigger === 'manual' || revChanged
        ? await synthesizeSubconsciousInsightWithGemini(preSnapshot, workspaceFiles)
        : null;

    const result = await runExclusiveGraphMutation((current) => {
      const nowIso = new Date().toISOString();
      const det = runDeterministicDreamConsolidation({
        graph: current,
        workspaceFiles,
        memories,
        trigger,
        nowIso,
      });

      let nextGraph = det.graph;
      let nextLog = det.log;

      if (llmSynthesis?.insightTitle && llmSynthesis?.insightSummary) {
        const up = upsertTemporalNode(nextGraph, {
          key: 'sintesis_subconsciente_handoff',
          label: llmSynthesis.insightTitle.slice(0, 80),
          kind: 'insight',
          summary: llmSynthesis.insightSummary.slice(0, 320),
          state: 'active',
          ownerAgent: 'dreaming-engine',
          importance: 0.9,
          tags: ['dreaming', 'handoff', 'sintesis'],
          nowIso,
        });
        nextGraph = up.graph;
      }

      if (llmSynthesis?.proposedAction?.title && llmSynthesis?.proposedAction?.suggestedPrompt) {
        const dup = nextGraph.dreamActions.some(
          (a) =>
            a.status === 'proposed' &&
            a.title.toLowerCase() === llmSynthesis.proposedAction!.title.toLowerCase()
        );
        if (!dup) {
          nextGraph = {
            ...nextGraph,
            dreamActions: [
              {
                id: crypto.randomUUID(),
                title: llmSynthesis.proposedAction.title.slice(0, 100),
                rationale: llmSynthesis.proposedAction.rationale.slice(0, 260),
                suggestedPrompt: llmSynthesis.proposedAction.suggestedPrompt.slice(0, 500),
                priority: llmSynthesis.proposedAction.priority || 'media',
                status: 'proposed' as const,
                createdAt: nowIso,
                updatedAt: nowIso,
              },
              ...nextGraph.dreamActions,
            ].slice(0, 20),
          };
          nextLog = {
            ...nextLog,
            actionsGenerated: nextLog.actionsGenerated + 1,
            summary: `${nextLog.summary} + síntesis LLM.`,
          };
          nextGraph = {
            ...nextGraph,
            dreamLogs: [nextLog, ...nextGraph.dreamLogs.slice(1)].slice(0, 20),
          };
        }
      }

      return { next: nextGraph, result: { snapshot: nextGraph, log: nextLog } };
    });

    lastDreamAt = result.log.timestamp;
    lastDreamedRevision = getActivityRevision();
    return result;
  } finally {
    isDreaming = false;
  }
}

export function getDreamEngineStatus(): DreamEngineStatus {
  const graph = readHybridGraph();
  return {
    idleSeconds: getIdleSeconds(),
    idleThresholdSeconds: IDLE_THRESHOLD_SECONDS,
    activeAgentRuns: getActiveAgentRuns(),
    lastDreamAt: lastDreamAt || graph.dreamLogs[0]?.timestamp || null,
    isDreaming,
  };
}

export function startDreamEngine(): void {
  if (loopTimer) return;
  loopTimer = setInterval(() => {
    if (isDreaming) return;
    if (getActiveAgentRuns() > 0) return;
    const idleSec = getIdleSeconds();
    if (idleSec < IDLE_THRESHOLD_SECONDS) return;

    const currentRev = getActivityRevision();
    if (currentRev === lastDreamedRevision && lastDreamAt !== null) {
      return;
    }

    triggerDreamCycle('idle').catch((err) => {
      console.error('Error en ciclo Dreaming:', err);
    });
  }, CHECK_INTERVAL_MS);
  loopTimer.unref();
}

export function stopDreamEngine(): void {
  if (loopTimer) {
    clearInterval(loopTimer);
    loopTimer = null;
  }
}

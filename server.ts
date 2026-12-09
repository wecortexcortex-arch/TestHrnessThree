import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import {
  deleteWorkspaceFile,
  getBashHistory,
  listWorkspaceFiles,
  readWorkspaceFile,
  runBashCommand,
  writeWorkspaceFile,
} from './server/bashRunner';
import { runGeminiAgentTurn, transcribeAudioWithGemini } from './server/geminiAgent';
import {
  listAppSourceFiles,
  registerFrontendHotPatchHook,
} from './server/hotPatchTools';
import { runLocalAgentTurn } from './server/localAgent';
import {
  clearWebLlmCookies,
  getAvailableWebBrowsers,
  getWebLlmCookiesStatus,
  installPlaywrightFirefox,
  runWebLlmAgentTurn,
  saveWebLlmCookies,
} from './server/webLlmAgent';
import { isWebModelId, resolveDefaultWebConfigForModel } from './src/lib/labEngine';
import {
  clearYouTubeCookies,
  collectHostSnapshot,
  saveYouTubeCookies,
} from './server/hostEmbodiment';
import {
  probeWorkspaceMedia,
  streamMediaFileWithRanges,
  transcodeVideoToBrowserMp4,
} from './server/mediaUtils';
import {
  DEFAULT_LOCAL_MODEL_ID,
  ensureLocalLlmRunning,
  getInstalledLocalModelId,
  getLocalLlmStatus,
  stopLocalLlm,
} from './server/localLlm';
import {
  addOrUpdateMcpServer,
  callMcpTool,
  connectMcpServer,
  disconnectMcpServer,
  getMcpServerStatuses,
  initDefaultMcpServers,
  removeMcpServer,
} from './server/mcpManager';
import {
  getDreamEngineStatus,
  startDreamEngine,
  stopDreamEngine,
  triggerDreamCycle,
} from './server/dreamEngine';
import {
  mutateTemporalEdge,
  mutateTemporalNode,
  readHybridGraph,
  recordSystemActivity,
  syncLegacyMemoryToGraph,
  updateDreamActionStatus,
} from './server/memoryGraph';
import {
  WORKSPACE_DIR,
  createDefaultSession,
  deleteMemory,
  deleteSession,
  ensureDirectories,
  getSession,
  listMemories,
  listSessions,
  saveSession,
  upsertMemory,
} from './server/storage';
import {
  getBoardSummary,
  readBoardEvents,
  readHandoffInbox,
} from './server/centralBoard';
import { runCognitiveDiagnosticSuite } from './server/cognitiveDiagnostics';
import { runStressBenchmarkSuite } from './server/stressBenchmarks';
import {
  applyDefaultModelToOrgChart,
  cleanLabTempCache,
  enrichAndSaveLabIntel,
  executeLabSceneWithAgent,
  executeLabTaskWithParallelTeam,
  generateNewLabEnterprise,
  getLabResourcesSnapshot,
  hireTaskTemporaryRole,
  listLabSummaries,
  manageLabExternalTool,
  planLabFromTaskPrompt,
  postLabChannelMessage,
  readLabEnterprise,
  recordLabTacitLearning,
  removeTaskTemporaryRole,
  respawnStatelessRoleInTask,
  runLabBusinessChatTurn,
  runLabCoordinationAudit,
  seedAndSelectCodigoCosmosLab,
  selectActiveLab,
  updateLabRoleModel,
  updateLabScene,
  updateRolePlaybook,
  updateTaskTimeline,
} from './server/labEngine';
import {
  addLabIntelRelation,
  clearLabChatMessages,
  deleteLabIntelEntity,
  deleteLabMemory,
  getLabIsolatedState,
  listLabIntel,
  listLabMemories,
  readLabGraph,
  syncLabMemoryToGraph,
  upsertLabMemory,
} from './server/labMemoryStore';
import { generateVoiceoverFile, type GeminiTtsVoice } from './server/ttsGenerator';
import type {
  ChannelMessage,
  ChatMessage,
  LabIntelEntityKind,
  LabIntelRelationType,
  LabTimelineClip,
  LocalModelId,
  McpServerConfig,
  ModelId,
  StressBenchmarkBlockId,
  TacitKnowledgeEntry,
  TemporalEdgeRelation,
  TemporalNodeKind,
  TemporalNodeState,
  WebLlmConfig,
} from './src/types';

const PORT = 3000;

async function startServer() {
  ensureDirectories();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // Initialize built-in & enabled MCP servers asynchronously on boot
  initDefaultMcpServers().catch((err) => {
    console.error('Error initializing MCP servers:', err);
  });

  // Warm up local LLM server in background if installed
  const installedLocal = getInstalledLocalModelId();
  if (installedLocal) {
    ensureLocalLlmRunning(installedLocal).catch((err) => {
      console.error('Error iniciando modelo local:', err);
    });
  }

  // Start background Dreaming / Subconscious consolidation engine
  startDreamEngine();

  // --- Health ---
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, workspaceDir: WORKSPACE_DIR });
  });

  app.get('/api/local-llm/status', async (_req, res) => {
    res.json(await getLocalLlmStatus());
  });

  // --- Voice Transcription (Gemini 3.5 Transcribe) ---
  app.post('/api/audio/transcribe', async (req, res) => {
    const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
    const dataBase64 = typeof req.body?.dataBase64 === 'string' ? req.body.dataBase64.trim() : '';
    if (!dataBase64) {
      res.status(400).json({ error: 'No se recibió audio para transcribir.' });
      return;
    }
    try {
      const result = await transcribeAudioWithGemini({ mimeType, dataBase64 });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: msg });
    }
  });

  // --- Voiceover TTS (Gemini 3.8 Flash Lite TTS) ---
  app.post('/api/tts/generate', async (req, res) => {
    const text = typeof req.body?.text === 'string' ? req.body.text : '';
    const outputPath =
      typeof req.body?.outputPath === 'string' ? req.body.outputPath : 'voz_en_off.mp3';
    const voiceName =
      typeof req.body?.voiceName === 'string'
        ? (req.body.voiceName as GeminiTtsVoice)
        : 'Charon';
    const style = typeof req.body?.style === 'string' ? req.body.style : undefined;
    const cleanSilences = req.body?.cleanSilences !== false;
    try {
      const result = await generateVoiceoverFile({
        text,
        outputRelPath: outputPath,
        voiceName,
        style,
        cleanSilences,
      });
      recordSystemActivity(true);
      res.status(201).json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: msg });
    }
  });

  // --- Sessions ---
  app.get('/api/sessions', (_req, res) => {
    res.json({ sessions: listSessions() });
  });

  app.post('/api/sessions', (req, res) => {
    const title = typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim()
      : 'Nueva conversación';
    const session = saveSession(createDefaultSession(title));
    res.status(201).json({ session, sessions: listSessions() });
  });

  app.patch('/api/sessions/:id', (req, res) => {
    const existing = getSession(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Sesión no encontrada' });
      return;
    }
    const nextModel =
      typeof req.body?.model === 'string' && req.body.model.trim()
        ? (req.body.model.trim() as ModelId)
        : existing.model;
    const nextWebConfig =
      req.body?.webLlmConfig && typeof req.body.webLlmConfig === 'object'
        ? resolveDefaultWebConfigForModel(nextModel, req.body.webLlmConfig as Partial<WebLlmConfig>)
        : isWebModelId(nextModel)
          ? resolveDefaultWebConfigForModel(nextModel, existing.webLlmConfig)
          : existing.webLlmConfig;
    const updated = saveSession({
      ...existing,
      title: typeof req.body?.title === 'string' ? req.body.title : existing.title,
      model: nextModel,
      webLlmConfig: nextWebConfig,
      systemInstruction:
        typeof req.body?.systemInstruction === 'string'
          ? req.body.systemInstruction
          : existing.systemInstruction,
      enabledTools: req.body?.enabledTools || existing.enabledTools,
    });
    res.json({ session: updated });
  });

  app.delete('/api/sessions/:id', (req, res) => {
    const sessions = deleteSession(req.params.id);
    res.json({ sessions });
  });

  // --- Agent Prompt Run (SSE) ---
  app.post('/api/agent/run', async (req, res) => {
    const sessionId = typeof req.body?.sessionId === 'string' ? req.body.sessionId : '';
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    const model = req.body?.model;
    const systemInstruction = req.body?.systemInstruction;
    const enabledTools = req.body?.enabledTools;

    if (!prompt) {
      res.status(400).json({ error: 'El prompt no puede estar vacío.' });
      return;
    }

    let session = sessionId ? getSession(sessionId) : undefined;
    if (!session) {
      session = createDefaultSession(prompt.slice(0, 42));
    }

    if (typeof model === 'string' && model.trim()) {
      session.model = model.trim() as ModelId;
    }
    if (req.body?.webLlmConfig && typeof req.body.webLlmConfig === 'object') {
      session.webLlmConfig = resolveDefaultWebConfigForModel(
        session.model,
        req.body.webLlmConfig as Partial<WebLlmConfig>
      );
    } else if (isWebModelId(session.model) && !session.webLlmConfig) {
      session.webLlmConfig = resolveDefaultWebConfigForModel(session.model);
    }
    if (typeof systemInstruction === 'string') {
      session.systemInstruction = systemInstruction;
    }
    if (enabledTools && typeof enabledTools === 'object') {
      session.enabledTools = {
        bash: Boolean(enabledTools.bash),
        memory: Boolean(enabledTools.memory),
        mcp: Boolean(enabledTools.mcp),
      };
    }

    if (session.messages.length === 0 && session.title.startsWith('Nueva') || session.title === 'Sesión inicial') {
      session.title = prompt.length > 42 ? `${prompt.slice(0, 42)}…` : prompt;
    }

    const userMsg: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'user',
      content: prompt,
      createdAt: new Date().toISOString(),
    };

    const historyBefore = [...session.messages];
    session.messages.push(userMsg);
    saveSession(session);

    // Setup SSE
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendSse = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);

    try {
      const { text, traces } =
        isWebModelId(session.model)
          ? await runWebLlmAgentTurn({
              model: session.model,
              webLlmConfig: session.webLlmConfig,
              systemInstruction: session.systemInstruction,
              historyMessages: historyBefore,
              userPrompt: prompt,
              enabledTools: session.enabledTools,
              onEvent: (evt) => {
                sendSse(evt.type, evt.data);
              },
            })
          : session.model.startsWith('local-')
            ? await runLocalAgentTurn({
                model: (session.model as LocalModelId) || DEFAULT_LOCAL_MODEL_ID,
                systemInstruction: session.systemInstruction,
                historyMessages: historyBefore,
                userPrompt: prompt,
                enabledTools: session.enabledTools,
                onEvent: (evt) => {
                  sendSse(evt.type, evt.data);
                },
              })
            : await runGeminiAgentTurn({
                model: session.model,
                systemInstruction: session.systemInstruction,
                historyMessages: historyBefore,
                userPrompt: prompt,
                enabledTools: session.enabledTools,
                onEvent: (evt) => {
                  sendSse(evt.type, evt.data);
                },
              });

      const assistantMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: text,
        createdAt: new Date().toISOString(),
        model: session.model,
        traces,
      };
      session.messages.push(assistantMsg);
      const savedSession = saveSession(session);

      sendSse('done', {
        session: savedSession,
        memories: listMemories(),
        hybridMemory: readHybridGraph(),
        dreamStatus: getDreamEngineStatus(),
      });
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : String(err);
      const errMsg: ChatMessage = {
        id: crypto.randomUUID(),
        role: 'assistant',
        content: '',
        error: errorMessage,
        createdAt: new Date().toISOString(),
        model: session.model,
      };
      session.messages.push(errMsg);
      const savedSession = saveSession(session);

      sendSse('error', {
        error: errorMessage,
        session: savedSession,
      });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  // --- Memory Endpoints ---
  app.get('/api/memories', (_req, res) => {
    res.json({ memories: listMemories() });
  });

  app.post('/api/memories', async (req, res) => {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!key || !content) {
      res.status(400).json({ error: 'La clave y el contenido son obligatorios.' });
      return;
    }
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map(String).filter(Boolean)
      : typeof req.body?.tags === 'string'
        ? req.body.tags
            .split(',')
            .map((t: string) => t.trim())
            .filter(Boolean)
        : [];
    const entry = upsertMemory({
      id: typeof req.body?.id === 'string' ? req.body.id : undefined,
      key,
      category: typeof req.body?.category === 'string' ? req.body.category.trim() : 'general',
      content,
      tags,
      source: 'usuario',
    });
    await syncLegacyMemoryToGraph({
      key: entry.key,
      category: entry.category,
      content: entry.content,
      tags: entry.tags,
      source: 'usuario',
    }).catch(() => {});
    res.status(201).json({ entry, memories: listMemories(), hybridMemory: readHybridGraph() });
  });

  app.delete('/api/memories/:id', (req, res) => {
    const ok = deleteMemory(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Entrada de memoria no encontrada.' });
      return;
    }
    res.json({ ok: true, memories: listMemories() });
  });

  // --- Hybrid Temporal Graph & Dreaming Engine Endpoints ---
  app.get('/api/memory/hybrid', (_req, res) => {
    res.json({
      graph: readHybridGraph(),
      dreamStatus: getDreamEngineStatus(),
    });
  });

  app.post('/api/memory/graph/node', async (req, res) => {
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
    if (!key || !summary) {
      res.status(400).json({ error: 'La clave y el resumen del nodo son obligatorios.' });
      return;
    }
    try {
      const node = await mutateTemporalNode({
        key,
        label: typeof req.body?.label === 'string' ? req.body.label : undefined,
        kind: (req.body?.kind as TemporalNodeKind) || 'fact',
        summary,
        state: (req.body?.state as TemporalNodeState) || 'active',
        ownerAgent: typeof req.body?.ownerAgent === 'string' ? req.body.ownerAgent : 'usuario',
        tags: Array.isArray(req.body?.tags) ? req.body.tags.map(String) : undefined,
        expectedVersion:
          typeof req.body?.expectedVersion === 'number' ? req.body.expectedVersion : undefined,
      });
      res.status(201).json({
        node,
        graph: readHybridGraph(),
        dreamStatus: getDreamEngineStatus(),
      });
    } catch (err) {
      res.status(409).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/memory/graph/edge', async (req, res) => {
    const fromKeyOrId = typeof req.body?.fromKeyOrId === 'string' ? req.body.fromKeyOrId : '';
    const toKeyOrId = typeof req.body?.toKeyOrId === 'string' ? req.body.toKeyOrId : '';
    const relation = (req.body?.relation as TemporalEdgeRelation) || 'related_to';
    if (!fromKeyOrId || !toKeyOrId) {
      res.status(400).json({ error: 'Se requieren fromKeyOrId y toKeyOrId.' });
      return;
    }
    try {
      const edge = await mutateTemporalEdge({
        fromKeyOrId,
        toKeyOrId,
        relation,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
        actor: 'usuario',
      });
      res.status(201).json({ edge, graph: readHybridGraph() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/memory/dream', async (_req, res) => {
    try {
      const result = await triggerDreamCycle('manual');
      res.json({
        log: result.log,
        graph: result.snapshot,
        dreamStatus: getDreamEngineStatus(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/memory/dream/actions/:id', async (req, res) => {
    const status = req.body?.status;
    if (status !== 'proposed' && status !== 'executed' && status !== 'dismissed') {
      res.status(400).json({ error: 'Estado de acción inválido.' });
      return;
    }
    const graph = await updateDreamActionStatus(req.params.id, status);
    res.json({ graph, dreamStatus: getDreamEngineStatus() });
  });

  // --- Laboratorio / Empresa Autónoma Multi-Agente ---
  app.get('/api/lab', async (_req, res) => {
    try {
      const snap = await getLabResourcesSnapshot();
      res.json({
        lab: snap.lab,
        computerResources: snap.computerResources,
        labs: listLabSummaries(),
        isolatedState: getLabIsolatedState(snap.lab.id, snap.lab.orgChart),
      });
    } catch {
      const fallbackLab = readLabEnterprise();
      res.json({
        lab: fallbackLab,
        labs: listLabSummaries(),
        isolatedState: getLabIsolatedState(fallbackLab.id, fallbackLab.orgChart),
      });
    }
  });

  app.get('/api/lab/workspace-state', (_req, res) => {
    const lab = readLabEnterprise();
    res.json({
      lab,
      state: getLabIsolatedState(lab.id, lab.orgChart),
    });
  });

  app.get('/api/lab/resources', async (_req, res) => {
    try {
      const snap = await getLabResourcesSnapshot();
      res.json(snap);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/resources/clean-cache', async (_req, res) => {
    try {
      const result = await cleanLabTempCache();
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/select', (req, res) => {
    const labId = typeof req.body?.labId === 'string' ? req.body.labId.trim() : '';
    if (!labId) {
      res.status(400).json({ error: 'Se requiere labId.' });
      return;
    }
    try {
      const lab = selectActiveLab(labId);
      res.json({
        lab,
        labs: listLabSummaries(),
        isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
      });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/generate', async (req, res) => {
    const problemStatement =
      typeof req.body?.problemStatement === 'string' ? req.body.problemStatement.trim() : '';
    const evaluatorModel = (
      typeof req.body?.evaluatorModel === 'string' ? req.body.evaluatorModel : 'gemini-4-hydrogen'
    ) as ModelId;
    if (!problemStatement) {
      res.status(400).json({ error: 'Describe el problema o empresa a construir.' });
      return;
    }
    try {
      const lab = await generateNewLabEnterprise({ problemStatement, evaluatorModel });
      res.status(201).json({
        lab,
        labs: listLabSummaries(),
        isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
        hybridMemory: readHybridGraph(),
        dreamStatus: getDreamEngineStatus(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/default-model', async (req, res) => {
    const defaultModel =
      typeof req.body?.defaultModel === 'string' ? (req.body.defaultModel.trim() as ModelId) : '';
    const parallelMode =
      req.body?.parallelMode === 'secuencial' ? 'secuencial' : 'paralelo';
    const defaultWebLlmConfig =
      req.body?.defaultWebLlmConfig && typeof req.body.defaultWebLlmConfig === 'object'
        ? (req.body.defaultWebLlmConfig as Partial<WebLlmConfig>)
        : undefined;
    if (!defaultModel) {
      res.status(400).json({ error: 'Debes especificar el modelo LLM por defecto.' });
      return;
    }
    try {
      const lab = await applyDefaultModelToOrgChart({
        defaultModel,
        parallelMode,
        defaultWebLlmConfig,
      });
      res.json({
        lab,
        labs: listLabSummaries(),
        hybridMemory: readHybridGraph(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tasks/plan', async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Describe la tarea para evaluar su complejidad y derivar la arquitectura.' });
      return;
    }
    const overrideDefaultModel =
      typeof req.body?.overrideDefaultModel === 'string' && req.body.overrideDefaultModel.trim()
        ? (req.body.overrideDefaultModel.trim() as ModelId)
        : undefined;
    const overrideWebLlmConfig =
      req.body?.overrideWebLlmConfig && typeof req.body.overrideWebLlmConfig === 'object'
        ? (req.body.overrideWebLlmConfig as Partial<WebLlmConfig>)
        : undefined;
    try {
      const out = await planLabFromTaskPrompt({
        prompt,
        overrideDefaultModel,
        overrideWebLlmConfig,
      });
      res.json({
        lab: out.lab,
        wavePlan: out.wavePlan,
        labs: listLabSummaries(),
        hybridMemory: readHybridGraph(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tools/manage', async (req, res) => {
    const toolId = typeof req.body?.toolId === 'string' ? req.body.toolId.trim() : '';
    const action = req.body?.action;
    if (!toolId || (action !== 'check' && action !== 'install' && action !== 'uninstall')) {
      res.status(400).json({ error: 'Se requiere toolId y acción válida (check/install/uninstall).' });
      return;
    }
    try {
      const result = await manageLabExternalTool({ toolId, action });
      res.json({
        ...result,
        hybridMemory: readHybridGraph(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/seed-cosmos', async (_req, res) => {
    try {
      const out = await seedAndSelectCodigoCosmosLab();
      res.json({
        lab: out.lab,
        task: out.task,
        labs: listLabSummaries(),
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
        hybridMemory: readHybridGraph(),
        files: listWorkspaceFiles(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tasks', async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'Escribe la tarea o descripción del nuevo video.' });
      return;
    }
    const executionMode =
      req.body?.executionMode === 'secuencial' ? 'secuencial' : 'paralelo';
    const useDefaultModel = Boolean(req.body?.useDefaultModel);
    const overrideDefaultModel =
      typeof req.body?.overrideDefaultModel === 'string' && req.body.overrideDefaultModel.trim()
        ? (req.body.overrideDefaultModel.trim() as ModelId)
        : undefined;
    const overrideWebLlmConfig =
      req.body?.overrideWebLlmConfig && typeof req.body.overrideWebLlmConfig === 'object'
        ? (req.body.overrideWebLlmConfig as Partial<WebLlmConfig>)
        : undefined;
    const appendToScenes = req.body?.appendToScenes !== false;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendSse = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);

    try {
      const out = await executeLabTaskWithParallelTeam({
        prompt,
        executionMode,
        useDefaultModel,
        overrideDefaultModel,
        overrideWebLlmConfig,
        appendToScenes,
        onEvent: (evt) => sendSse(evt.type, evt.data),
      });
      sendSse('done', {
        lab: out.lab,
        labs: listLabSummaries(),
        task: out.task,
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
        hybridMemory: out.hybridMemory,
        dreamStatus: getDreamEngineStatus(),
        files: listWorkspaceFiles(),
      });
    } catch (err) {
      sendSse('error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  app.post('/api/lab/coordinate', async (_req, res) => {
    try {
      const result = await runLabCoordinationAudit();
      res.json({
        ...result,
        hybridMemory: readHybridGraph(),
        dreamStatus: getDreamEngineStatus(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/lab/roles/:roleId', async (req, res) => {
    try {
      const lab = await updateLabRoleModel(req.params.roleId, {
        assignedModel:
          typeof req.body?.assignedModel === 'string'
            ? (req.body.assignedModel as ModelId)
            : undefined,
        systemPrompt:
          typeof req.body?.systemPrompt === 'string' ? req.body.systemPrompt : undefined,
        webLlmConfig:
          req.body?.webLlmConfig && typeof req.body.webLlmConfig === 'object'
            ? (req.body.webLlmConfig as Partial<WebLlmConfig>)
            : undefined,
      });
      res.json({ lab, labs: listLabSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/lab/scenes/:sceneId', async (req, res) => {
    try {
      const lab = await updateLabScene(req.params.sceneId, {
        humanStatus:
          req.body?.humanStatus === 'completada' || req.body?.humanStatus === 'pendiente'
            ? req.body.humanStatus
            : undefined,
        humanNotes: typeof req.body?.humanNotes === 'string' ? req.body.humanNotes : undefined,
        narrationScript:
          typeof req.body?.narrationScript === 'string' ? req.body.narrationScript : undefined,
        cameraAnd3dSpec:
          typeof req.body?.cameraAnd3dSpec === 'string' ? req.body.cameraAnd3dSpec : undefined,
        assignedRoleId:
          typeof req.body?.assignedRoleId === 'string' ? req.body.assignedRoleId : undefined,
      });
      res.json({
        lab,
        hybridMemory: readHybridGraph(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/scenes/:sceneId/execute', async (req, res) => {
    const roleIdOverride =
      typeof req.body?.roleId === 'string' ? req.body.roleId : undefined;
    const modelOverride =
      typeof req.body?.model === 'string' ? (req.body.model as ModelId) : undefined;
    const webLlmConfig =
      req.body?.webLlmConfig && typeof req.body.webLlmConfig === 'object'
        ? (req.body.webLlmConfig as Partial<WebLlmConfig>)
        : undefined;
    const extraInstruction =
      typeof req.body?.extraInstruction === 'string' ? req.body.extraInstruction : undefined;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendSse = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);

    try {
      const out = await executeLabSceneWithAgent({
        sceneId: req.params.sceneId,
        roleIdOverride,
        modelOverride,
        webLlmConfig,
        extraInstruction,
        onEvent: (evt) => sendSse(evt.type, evt.data),
      });
      sendSse('done', {
        lab: out.lab,
        text: out.text,
        traces: out.traces,
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
        hybridMemory: out.hybridMemory,
        dreamStatus: getDreamEngineStatus(),
        files: listWorkspaceFiles(),
      });
    } catch (err) {
      sendSse('error', {
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  app.post('/api/lab/channels/message', async (req, res) => {
    const channelId = typeof req.body?.channelId === 'string' ? req.body.channelId : '';
    const fromRoleId =
      typeof req.body?.fromRoleId === 'string' ? req.body.fromRoleId : 'humano';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!channelId || !content) {
      res.status(400).json({ error: 'Se requiere canal y contenido del mensaje.' });
      return;
    }
    try {
      const lab = await postLabChannelMessage({
        channelId,
        fromRoleId,
        toRoleId: typeof req.body?.toRoleId === 'string' ? req.body.toRoleId : undefined,
        kind: (req.body?.kind as ChannelMessage['kind']) || 'propuesta',
        content,
        validationStatus:
          (req.body?.validationStatus as ChannelMessage['validationStatus']) || 'aprobado',
      });
      res.status(201).json({ lab });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tacit', async (req, res) => {
    const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
    const learning = typeof req.body?.learning === 'string' ? req.body.learning.trim() : '';
    const mitigationOrReuse =
      typeof req.body?.mitigationOrReuse === 'string' ? req.body.mitigationOrReuse.trim() : '';
    if (!title || !learning) {
      res.status(400).json({ error: 'Título y aprendizaje son obligatorios.' });
      return;
    }
    try {
      const { lab, entry } = await recordLabTacitLearning({
        kind: (req.body?.kind as TacitKnowledgeEntry['kind']) || 'tacito',
        roleId: typeof req.body?.roleId === 'string' ? req.body.roleId : 'humano',
        sceneId: typeof req.body?.sceneId === 'string' ? req.body.sceneId : undefined,
        title,
        learning,
        mitigationOrReuse: mitigationOrReuse || learning,
      });
      res.status(201).json({
        lab,
        entry,
        hybridMemory: readHybridGraph(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/lab/board', (_req, res) => {
    try {
      const lab = readLabEnterprise();
      const events = readBoardEvents(lab.id, 60);
      const inbox = readHandoffInbox(lab.id);
      const summary = getBoardSummary(lab.id);
      res.json({
        labId: lab.id,
        summary,
        events,
        contracts: inbox.contracts,
        delegations: inbox.delegations,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tasks/:taskId/respawn', async (req, res) => {
    const roleId = typeof req.body?.roleId === 'string' ? req.body.roleId.trim() : '';
    if (!roleId) {
      res.status(400).json({ error: 'Se requiere roleId para levantar instancia stateless.' });
      return;
    }
    try {
      const out = await respawnStatelessRoleInTask({
        taskId: req.params.taskId,
        roleId,
      });
      res.json({
        ...out,
        labs: listLabSummaries(),
        files: listWorkspaceFiles(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/lab/roles/:roleId/playbook', async (req, res) => {
    const playbookMarkdown =
      typeof req.body?.playbookMarkdown === 'string' ? req.body.playbookMarkdown : '';
    if (!playbookMarkdown.trim()) {
      res.status(400).json({ error: 'El contenido de playbook.md no puede estar vacío.' });
      return;
    }
    try {
      const lab = await updateRolePlaybook(req.params.roleId, playbookMarkdown);
      res.json({ lab, labs: listLabSummaries() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/diagnostics/run', (_req, res) => {
    try {
      const lab = readLabEnterprise();
      const report = runCognitiveDiagnosticSuite(lab);
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/benchmarks/run', async (req, res) => {
    try {
      const rawBlock = Number(req.body?.block);
      const blockFilter =
        rawBlock >= 1 && rawBlock <= 5
          ? (rawBlock as StressBenchmarkBlockId)
          : undefined;
      const lab = readLabEnterprise();
      const report = await runStressBenchmarkSuite(lab, blockFilter);
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Lab Isolated Chat, Memories, Verified CRM Intel, Hiring & CapCut Timeline ---
  app.post('/api/lab/chat', async (req, res) => {
    const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
    if (!prompt) {
      res.status(400).json({ error: 'El mensaje para el chat del laboratorio no puede estar vacío.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendSse = (event: string, payload: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
      }
    };

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 15000);

    try {
      const out = await runLabBusinessChatTurn({
        prompt,
        model:
          typeof req.body?.model === 'string' && req.body.model.trim()
            ? (req.body.model.trim() as ModelId)
            : undefined,
        webLlmConfig:
          req.body?.webLlmConfig && typeof req.body.webLlmConfig === 'object'
            ? (req.body.webLlmConfig as Partial<WebLlmConfig>)
            : undefined,
        roleId: typeof req.body?.roleId === 'string' ? req.body.roleId : undefined,
        enabledTools:
          req.body?.enabledTools && typeof req.body.enabledTools === 'object'
            ? {
                bash: Boolean(req.body.enabledTools.bash),
                memory: Boolean(req.body.enabledTools.memory),
                mcp: Boolean(req.body.enabledTools.mcp),
              }
            : undefined,
        onEvent: (evt) => sendSse(evt.type, evt.data),
      });
      sendSse('done', {
        text: out.text,
        traces: out.traces,
        lab: out.lab,
        isolatedState: out.state,
        messages: out.messages,
        files: listWorkspaceFiles(),
      });
    } catch (err) {
      sendSse('error', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      clearInterval(heartbeat);
      res.end();
    }
  });

  app.delete('/api/lab/chat', async (_req, res) => {
    const lab = readLabEnterprise();
    await clearLabChatMessages(lab.id);
    res.json({ isolatedState: getLabIsolatedState(lab.id, lab.orgChart) });
  });

  app.post('/api/lab/memories', async (req, res) => {
    const lab = readLabEnterprise();
    const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    if (!key || !content) {
      res.status(400).json({ error: 'Clave y contenido son obligatorios.' });
      return;
    }
    const tags = Array.isArray(req.body?.tags)
      ? req.body.tags.map(String).filter(Boolean)
      : typeof req.body?.tags === 'string'
        ? req.body.tags
            .split(',')
            .map((t: string) => t.trim())
            .filter(Boolean)
        : [];
    const entry = await upsertLabMemory(lab.id, {
      key,
      category: typeof req.body?.category === 'string' ? req.body.category.trim() : 'negocio',
      content,
      tags,
      source: 'usuario',
    });
    await syncLabMemoryToGraph(lab.id, {
      key: entry.key,
      category: entry.category,
      content: entry.content,
      tags: entry.tags,
      source: 'usuario',
    }).catch(() => undefined);
    res.status(201).json({
      entry,
      memories: listLabMemories(lab.id),
      graph: readLabGraph(lab.id),
      isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
    });
  });

  app.delete('/api/lab/memories/:id', async (req, res) => {
    const lab = readLabEnterprise();
    const ok = await deleteLabMemory(lab.id, req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Memoria aislada no encontrada en este laboratorio.' });
      return;
    }
    res.json({
      ok: true,
      isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
    });
  });

  app.get('/api/lab/intel', (_req, res) => {
    const lab = readLabEnterprise();
    res.json({
      ...listLabIntel(lab.id),
      isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
    });
  });

  app.post('/api/lab/intel', async (req, res) => {
    try {
      const out = await enrichAndSaveLabIntel({
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        kind: (req.body?.kind as LabIntelEntityKind) || undefined,
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        roleOrCategory:
          typeof req.body?.roleOrCategory === 'string' ? req.body.roleOrCategory : undefined,
        email: typeof req.body?.email === 'string' ? req.body.email : undefined,
        phone: typeof req.body?.phone === 'string' ? req.body.phone : undefined,
        channelName: typeof req.body?.channelName === 'string' ? req.body.channelName : undefined,
        subscribersCount:
          typeof req.body?.subscribersCount === 'string' ? req.body.subscribersCount : undefined,
        website: typeof req.body?.website === 'string' ? req.body.website : undefined,
        socialHandle:
          typeof req.body?.socialHandle === 'string' ? req.body.socialHandle : undefined,
        sourceUrl: typeof req.body?.sourceUrl === 'string' ? req.body.sourceUrl : undefined,
        sourceTitle: typeof req.body?.sourceTitle === 'string' ? req.body.sourceTitle : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        rawText: typeof req.body?.rawText === 'string' ? req.body.rawText : undefined,
        autoSearchMissing: req.body?.autoSearchMissing !== false,
        relatedToId: typeof req.body?.relatedToId === 'string' ? req.body.relatedToId : undefined,
        relationType: (req.body?.relationType as LabIntelRelationType) || undefined,
        relationNote:
          typeof req.body?.relationNote === 'string' ? req.body.relationNote : undefined,
      });
      res.status(201).json({
        ...out,
        isolatedState: out.state,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/lab/intel/:entityId', async (req, res) => {
    const lab = readLabEnterprise();
    const ok = await deleteLabIntelEntity(lab.id, req.params.entityId);
    if (!ok) {
      res.status(404).json({ error: 'Registro de CRM no encontrado en este laboratorio.' });
      return;
    }
    res.json({
      ok: true,
      isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
    });
  });

  app.post('/api/lab/intel/relations', async (req, res) => {
    const fromEntityId =
      typeof req.body?.fromEntityId === 'string' ? req.body.fromEntityId.trim() : '';
    const toEntityId =
      typeof req.body?.toEntityId === 'string' ? req.body.toEntityId.trim() : '';
    const relationType =
      (req.body?.relationType as LabIntelRelationType) || 'contacto_de';
    if (!fromEntityId || !toEntityId) {
      res.status(400).json({ error: 'Se requieren fromEntityId y toEntityId.' });
      return;
    }
    try {
      const lab = readLabEnterprise();
      const relation = await addLabIntelRelation(lab.id, {
        fromEntityId,
        toEntityId,
        relationType,
        evidenceUrl:
          typeof req.body?.evidenceUrl === 'string' ? req.body.evidenceUrl : undefined,
        note: typeof req.body?.note === 'string' ? req.body.note : undefined,
      });
      res.status(201).json({
        relation,
        isolatedState: getLabIsolatedState(lab.id, lab.orgChart),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/lab/tasks/:taskId/hire', async (req, res) => {
    try {
      const out = await hireTaskTemporaryRole(req.params.taskId, {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        title: typeof req.body?.title === 'string' ? req.body.title : '',
        specialty: typeof req.body?.specialty === 'string' ? req.body.specialty : undefined,
        assignedModel:
          typeof req.body?.assignedModel === 'string'
            ? (req.body.assignedModel as ModelId)
            : undefined,
        startSec: typeof req.body?.startSec === 'number' ? req.body.startSec : undefined,
        durationSec:
          typeof req.body?.durationSec === 'number' ? req.body.durationSec : undefined,
      });
      res.status(201).json({
        ...out,
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/lab/tasks/:taskId/hire/:roleId', async (req, res) => {
    try {
      const out = await removeTaskTemporaryRole(req.params.taskId, req.params.roleId);
      res.json({
        ...out,
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/lab/tasks/:taskId/timeline', async (req, res) => {
    try {
      const clips = Array.isArray(req.body?.clips)
        ? (req.body.clips as LabTimelineClip[])
        : [];
      const out = await updateTaskTimeline(req.params.taskId, {
        totalDurationSec:
          typeof req.body?.totalDurationSec === 'number'
            ? req.body.totalDurationSec
            : undefined,
        clips,
      });
      res.json({
        ...out,
        isolatedState: getLabIsolatedState(out.lab.id, out.lab.orgChart),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Bash & Workspace Files ---
  app.get('/api/bash/history', (_req, res) => {
    res.json({ history: getBashHistory(), workspaceDir: WORKSPACE_DIR });
  });

  app.post('/api/bash/exec', async (req, res) => {
    const command = typeof req.body?.command === 'string' ? req.body.command.trim() : '';
    if (!command) {
      res.status(400).json({ error: 'El comando bash no puede estar vacío.' });
      return;
    }
    try {
      const result = await runBashCommand(
        command,
        typeof req.body?.timeoutMs === 'number' ? req.body.timeoutMs : 45000,
        typeof req.body?.subdir === 'string' ? req.body.subdir : ''
      );
      recordSystemActivity(true);
      res.json({ result, files: listWorkspaceFiles() });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.get('/api/workspace/files', (req, res) => {
    const subdir = typeof req.query?.subdir === 'string' ? req.query.subdir : '';
    try {
      res.json({ files: listWorkspaceFiles(subdir), workspaceDir: WORKSPACE_DIR });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/workspace/file', (req, res) => {
    const filePath = typeof req.query?.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Falta el parámetro path.' });
      return;
    }
    try {
      const file = readWorkspaceFile(filePath);
      res.json(file);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/workspace/raw', (req, res) => {
    const filePath = typeof req.query?.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Falta el parámetro path.' });
      return;
    }
    try {
      const resolvedRoot = path.resolve(WORKSPACE_DIR);
      const cleaned = filePath
        .trim()
        .replace(/^\/app\/applet\//i, '')
        .replace(/^\/?\.?\/?workspace\//i, '')
        .replace(/^\/+/, '');
      const fullPath = path.resolve(resolvedRoot, cleaned);
      if (
        fullPath !== resolvedRoot &&
        !fullPath.startsWith(resolvedRoot + path.sep)
      ) {
        res.status(403).json({ error: 'Acceso denegado fuera de workspace.' });
        return;
      }
      streamMediaFileWithRanges(req, res, fullPath);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/workspace/media-probe', async (req, res) => {
    const filePath = typeof req.query?.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Falta el parámetro path.' });
      return;
    }
    try {
      const probe = await probeWorkspaceMedia(filePath);
      res.json(probe);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/workspace/media-repair', async (req, res) => {
    const filePath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const targetPath = typeof req.body?.targetPath === 'string' ? req.body.targetPath.trim() : undefined;
    if (!filePath) {
      res.status(400).json({ error: 'Falta la ruta del archivo multimedia.' });
      return;
    }
    try {
      const result = await transcodeVideoToBrowserMp4(filePath, targetPath);
      res.json({ ...result, files: listWorkspaceFiles() });
    } catch (err) {
      res.status(422).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/system/app-sources', (req, res) => {
    const query = typeof req.query?.query === 'string' ? req.query.query : '';
    const subdir = typeof req.query?.subdir === 'string' ? req.query.subdir : '';
    try {
      res.json(listAppSourceFiles({ query, subdir }));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/system/host', (_req, res) => {
    res.json({ host: collectHostSnapshot() });
  });

  app.post('/api/system/yt-cookies', (req, res) => {
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText : '';
    try {
      const result = saveYouTubeCookies(cookiesText);
      res.status(201).json({ ...result, host: collectHostSnapshot() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/system/yt-cookies', (_req, res) => {
    const result = clearYouTubeCookies();
    res.json({ ...result, host: collectHostSnapshot() });
  });

  app.get('/api/system/web-cookies', (_req, res) => {
    res.json(getWebLlmCookiesStatus());
  });

  app.post('/api/system/web-cookies', (req, res) => {
    const cookiesText = typeof req.body?.cookiesText === 'string' ? req.body.cookiesText : '';
    try {
      const result = saveWebLlmCookies(cookiesText);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/system/web-cookies', (_req, res) => {
    const result = clearWebLlmCookies();
    res.json({ ...result, ...getWebLlmCookiesStatus() });
  });

  app.get('/api/system/web-browsers', (_req, res) => {
    res.json({ browsers: getAvailableWebBrowsers() });
  });

  app.post('/api/system/web-browsers/install-firefox', async (_req, res) => {
    const result = await installPlaywrightFirefox();
    res.status(result.ok ? 200 : 500).json(result);
  });

  app.post('/api/workspace/file', (req, res) => {
    const filePath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
    const content = typeof req.body?.content === 'string' ? req.body.content : '';
    if (!filePath) {
      res.status(400).json({ error: 'La ruta del archivo es obligatoria.' });
      return;
    }
    try {
      const written = writeWorkspaceFile(filePath, content);
      res.status(201).json({ ...written, files: listWorkspaceFiles() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.delete('/api/workspace/file', (req, res) => {
    const filePath = typeof req.query?.path === 'string' ? req.query.path : '';
    if (!filePath) {
      res.status(400).json({ error: 'Falta el parámetro path.' });
      return;
    }
    try {
      const deleted = deleteWorkspaceFile(filePath);
      res.json({ deleted, files: listWorkspaceFiles() });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- MCP Servers ---
  app.get('/api/mcp/servers', (_req, res) => {
    res.json({ servers: getMcpServerStatuses() });
  });

  app.post('/api/mcp/servers', async (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const transport = req.body?.transport;
    if (!name || (transport !== 'stdio' && transport !== 'http' && transport !== 'sse')) {
      res.status(400).json({ error: 'Nombre y transporte válido (stdio/http/sse) requeridos.' });
      return;
    }
    const id =
      typeof req.body?.id === 'string' && req.body.id.trim()
        ? req.body.id.trim().replace(/[^a-zA-Z0-9_]/g, '_')
        : `mcp_${crypto.randomUUID().slice(0, 8)}`;

    const argsRaw = Array.isArray(req.body?.args)
      ? req.body.args.map(String)
      : typeof req.body?.args === 'string'
        ? req.body.args
            .split(/\s+/)
            .map((a: string) => a.trim())
            .filter(Boolean)
        : [];

    const config: McpServerConfig = {
      id,
      name,
      description:
        typeof req.body?.description === 'string' ? req.body.description.trim() : '',
      transport,
      command: typeof req.body?.command === 'string' ? req.body.command.trim() : undefined,
      args: argsRaw,
      url: typeof req.body?.url === 'string' ? req.body.url.trim() : undefined,
      enabled: req.body?.enabled !== false,
    };

    const servers = await addOrUpdateMcpServer(config);
    res.status(201).json({ servers });
  });

  app.post('/api/mcp/servers/:id/connect', async (req, res) => {
    await connectMcpServer(req.params.id);
    res.json({ servers: getMcpServerStatuses() });
  });

  app.post('/api/mcp/servers/:id/disconnect', async (req, res) => {
    await disconnectMcpServer(req.params.id);
    res.json({ servers: getMcpServerStatuses() });
  });

  app.delete('/api/mcp/servers/:id', async (req, res) => {
    const servers = await removeMcpServer(req.params.id);
    res.json({ servers });
  });

  app.post('/api/mcp/call', async (req, res) => {
    const serverId = typeof req.body?.serverId === 'string' ? req.body.serverId : '';
    const toolName = typeof req.body?.toolName === 'string' ? req.body.toolName : '';
    const args =
      req.body?.args && typeof req.body.args === 'object' ? req.body.args : {};
    if (!serverId || !toolName) {
      res.status(400).json({ error: 'Se requiere serverId y toolName.' });
      return;
    }
    try {
      const result = await callMcpTool(serverId, toolName, args);
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // --- Vite / Static ---
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) {
          next();
          return;
        }
        const code = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.send(code);
      } catch (err) {
        next(err);
      }
    });
    app.use(vite.middlewares);
    registerFrontendHotPatchHook(() => {
      vite.moduleGraph.invalidateAll();
    });
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Consola Agente ejecutándose en http://0.0.0.0:${PORT}`);
  });
  httpServer.requestTimeout = 0;
  httpServer.headersTimeout = 0;

  const handleShutdown = () => {
    stopDreamEngine();
    stopLocalLlm();
    process.exit(0);
  };
  process.on('SIGINT', handleShutdown);
  process.on('SIGTERM', handleShutdown);
}

startServer().catch((err) => {
  console.error('Error fatal al iniciar el servidor:', err);
  stopDreamEngine();
  stopLocalLlm();
  process.exit(1);
});

import { useCallback, useEffect, useState } from 'react';
import { BashTerminalView } from './components/BashTerminalView';
import { ChatWorkspace } from './components/ChatWorkspace';
import { LabView } from './components/LabView';
import { McpServersView } from './components/McpServersView';
import { MemoryView } from './components/MemoryView';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { isWebModelId, resolveDefaultWebConfigForModel } from './lib/labEngine';
import type {
  BashExecutionResult,
  ChannelMessage,
  ChatSession,
  CognitiveDiagnosticReport,
  DreamAction,
  DreamEngineStatus,
  HybridMemorySnapshot,
  LabEnterprise,
  LabIntelEntityKind,
  LabIntelRelationType,
  LabIsolatedMemoryState,
  LabSummaryItem,
  LabTaskRun,
  LabTimelineClip,
  McpServerStatus,
  McpTransportType,
  MemoryEntry,
  ModelId,
  StressBenchmarkBlockId,
  StressBenchmarkSuiteReport,
  TacitKnowledgeEntry,
  TemporalEdgeRelation,
  TemporalNodeKind,
  TemporalNodeState,
  ToolExecutionTrace,
  ViewTab,
  WebLlmConfig,
  WorkspaceFileItem,
} from './types';

export default function App() {
  const [activeTab, setActiveTab] = useState<ViewTab>('chat');
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>('');
  const [memories, setMemories] = useState<MemoryEntry[]>([]);
  const [hybridMemory, setHybridMemory] = useState<HybridMemorySnapshot | null>(null);
  const [dreamStatus, setDreamStatus] = useState<DreamEngineStatus | null>(null);
  const [bashHistory, setBashHistory] = useState<BashExecutionResult[]>([]);
  const [workspaceFiles, setWorkspaceFiles] = useState<WorkspaceFileItem[]>([]);
  const [workspaceDir, setWorkspaceDir] = useState<string>('');
  const [mcpServers, setMcpServers] = useState<McpServerStatus[]>([]);
  const [lab, setLab] = useState<LabEnterprise | null>(null);
  const [labs, setLabs] = useState<LabSummaryItem[]>([]);
  const [labWorkspaceState, setLabWorkspaceState] = useState<LabIsolatedMemoryState | null>(null);
  const [loadingInitial, setLoadingInitial] = useState(true);

  const [isRunningPrompt, setIsRunningPrompt] = useState(false);
  const [liveStatus, setLiveStatus] = useState('');
  const [liveTraces, setLiveTraces] = useState<ToolExecutionTrace[]>([]);

  const [isExecutingScene, setIsExecutingScene] = useState(false);
  const [liveSceneStatus, setLiveSceneStatus] = useState('');
  const [liveSceneTraces, setLiveSceneTraces] = useState<ToolExecutionTrace[]>([]);
  const [lastSceneResponse, setLastSceneResponse] = useState('');

  const [isRunningLabTask, setIsRunningLabTask] = useState(false);
  const [liveTask, setLiveTask] = useState<LabTaskRun | null>(null);
  const [liveTaskStatus, setLiveTaskStatus] = useState('');
  const [liveTaskTracesByRole, setLiveTaskTracesByRole] = useState<
    Record<string, ToolExecutionTrace[]>
  >({});
  const [isRunningLabChat, setIsRunningLabChat] = useState(false);
  const [liveLabChatStatus, setLiveLabChatStatus] = useState('');
  const [liveLabChatTraces, setLiveLabChatTraces] = useState<ToolExecutionTrace[]>([]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [sessRes, memRes, hybridRes, bashRes, filesRes, mcpRes, labRes] = await Promise.all([
        fetch('/api/sessions'),
        fetch('/api/memories'),
        fetch('/api/memory/hybrid'),
        fetch('/api/bash/history'),
        fetch('/api/workspace/files'),
        fetch('/api/mcp/servers'),
        fetch('/api/lab'),
      ]);

      if (sessRes.ok) {
        const d = await sessRes.json();
        setSessions(d.sessions || []);
        if (d.sessions?.length > 0) {
          setActiveSessionId((prev) =>
            prev && d.sessions.some((s: ChatSession) => s.id === prev) ? prev : d.sessions[0].id
          );
        }
      }
      if (memRes.ok) {
        const d = await memRes.json();
        setMemories(d.memories || []);
      }
      if (hybridRes.ok) {
        const d = await hybridRes.json();
        setHybridMemory(d.graph || null);
        setDreamStatus(d.dreamStatus || null);
      }
      if (bashRes.ok) {
        const d = await bashRes.json();
        setBashHistory(d.history || []);
        setWorkspaceDir(d.workspaceDir || '');
      }
      if (filesRes.ok) {
        const d = await filesRes.json();
        setWorkspaceFiles(d.files || []);
      }
      if (mcpRes.ok) {
        const d = await mcpRes.json();
        setMcpServers(d.servers || []);
      }
      if (labRes.ok) {
        const d = await labRes.json();
        setLab(d.lab || null);
        setLabs(d.labs || []);
        if (d.isolatedState) setLabWorkspaceState(d.isolatedState);
      }
    } finally {
      setLoadingInitial(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) || sessions[0];

  const handleNewSession = async () => {
    const res = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Nueva conversación' }),
    });
    if (res.ok) {
      const data = await res.json();
      setSessions(data.sessions);
      setActiveSessionId(data.session.id);
      setActiveTab('chat');
    }
  };

  const handleDeleteSession = async (id: string) => {
    const res = await fetch(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      setSessions(data.sessions);
      if (activeSessionId === id && data.sessions.length > 0) {
        setActiveSessionId(data.sessions[0].id);
      }
    }
  };

  const updateActiveSessionConfig = async (
    patch: Partial<
      Pick<ChatSession, 'model' | 'webLlmConfig' | 'systemInstruction' | 'enabledTools'>
    >
  ) => {
    if (!activeSession) return;
    setSessions((prev) =>
      prev.map((s) => (s.id === activeSession.id ? { ...s, ...patch } : s))
    );
    await fetch(`/api/sessions/${encodeURIComponent(activeSession.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  };

  const handleToggleTool = (tool: 'bash' | 'memory' | 'mcp') => {
    if (!activeSession) return;
    const next = {
      ...activeSession.enabledTools,
      [tool]: !activeSession.enabledTools[tool],
    };
    updateActiveSessionConfig({ enabledTools: next });
  };

  const handleSendPrompt = async (prompt: string) => {
    if (!activeSession || isRunningPrompt) return;

    const optimisticUserMsg = {
      id: `temp-${Date.now()}`,
      role: 'user' as const,
      content: prompt,
      createdAt: new Date().toISOString(),
    };
    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? { ...s, messages: [...s.messages, optimisticUserMsg] }
          : s
      )
    );

    setIsRunningPrompt(true);
    setLiveStatus('Iniciando ejecución...');
    setLiveTraces([]);

    try {
      const res = await fetch('/api/agent/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSession.id,
          prompt,
          model: activeSession.model,
          webLlmConfig: activeSession.webLlmConfig,
          systemInstruction: activeSession.systemInstruction,
          enabledTools: activeSession.enabledTools,
        }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: 'Error de red' }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataStr += line.slice(5).trim();
            }
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (eventName === 'status') {
            setLiveStatus(payload.message || '');
          } else if (eventName === 'tool_start') {
            setLiveTraces((prev) => [...prev, payload.trace]);
          } else if (eventName === 'tool_result') {
            setLiveTraces((prev) =>
              prev.map((t) => (t.id === payload.trace.id ? payload.trace : t))
            );
          } else if (eventName === 'done') {
            if (payload.session) {
              setSessions((prev) =>
                prev.map((s) => (s.id === payload.session.id ? payload.session : s))
              );
            }
            if (payload.memories) {
              setMemories(payload.memories);
            }
            if (payload.hybridMemory) {
              setHybridMemory(payload.hybridMemory);
            }
            if (payload.dreamStatus) {
              setDreamStatus(payload.dreamStatus);
            }
            // Refresh files and bash history silently after agent tools finish
            fetch('/api/workspace/files')
              .then((r) => r.json())
              .then((d) => d.files && setWorkspaceFiles(d.files))
              .catch(() => {});
            fetch('/api/bash/history')
              .then((r) => r.json())
              .then((d) => d.history && setBashHistory(d.history))
              .catch(() => {});
          } else if (eventName === 'error') {
            if (payload.session) {
              setSessions((prev) =>
                prev.map((s) => (s.id === payload.session.id ? payload.session : s))
              );
            }
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setSessions((prev) =>
        prev.map((s) =>
          s.id === activeSession.id
            ? {
                ...s,
                messages: [
                  ...s.messages,
                  {
                    id: `err-${Date.now()}`,
                    role: 'assistant',
                    content: '',
                    error: msg,
                    createdAt: new Date().toISOString(),
                  },
                ],
              }
            : s
        )
      );
    } finally {
      setIsRunningPrompt(false);
      setLiveStatus('');
      setLiveTraces([]);
    }
  };

  // --- Direct Bash & Workspace handlers ---
  const handleRunBash = async (command: string) => {
    const res = await fetch('/api/bash/exec', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ command }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error ejecutando comando');
    setBashHistory((prev) => [data.result, ...prev]);
    if (data.files) setWorkspaceFiles(data.files);
  };

  const handleRefreshFiles = async (subdir = '') => {
    const res = await fetch(
      `/api/workspace/files?subdir=${encodeURIComponent(subdir)}`
    );
    if (res.ok) {
      const data = await res.json();
      setWorkspaceFiles(data.files || []);
    }
  };

  const handleDeleteFile = async (filePath: string) => {
    const res = await fetch(
      `/api/workspace/file?path=${encodeURIComponent(filePath)}`,
      { method: 'DELETE' }
    );
    if (res.ok) {
      const data = await res.json();
      setWorkspaceFiles(data.files || []);
    }
  };

  // --- Memory handlers ---
  const handleSaveMemory = async (payload: {
    id?: string;
    key: string;
    category: string;
    content: string;
    tags: string[];
  }) => {
    const res = await fetch('/api/memories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar en memoria');
    setMemories(data.memories || []);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
  };

  const handleDeleteMemory = async (id: string) => {
    const res = await fetch(`/api/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      setMemories(data.memories || []);
    }
  };

  const handleSaveGraphNode = async (payload: {
    key: string;
    label?: string;
    kind: TemporalNodeKind;
    summary: string;
    state: TemporalNodeState;
    tags?: string[];
    expectedVersion?: number;
  }) => {
    const res = await fetch('/api/memory/graph/node', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el nodo temporal');
    if (data.graph) setHybridMemory(data.graph);
    if (data.dreamStatus) setDreamStatus(data.dreamStatus);
  };

  const handleCreateGraphEdge = async (payload: {
    fromKeyOrId: string;
    toKeyOrId: string;
    relation: TemporalEdgeRelation;
    note?: string;
  }) => {
    const res = await fetch('/api/memory/graph/edge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo enlazar nodos');
    if (data.graph) setHybridMemory(data.graph);
  };

  const handleTriggerDream = async () => {
    const res = await fetch('/api/memory/dream', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error ejecutando ciclo Dreaming');
    if (data.graph) setHybridMemory(data.graph);
    if (data.dreamStatus) setDreamStatus(data.dreamStatus);
  };

  const handleUpdateDreamAction = async (
    action: DreamAction,
    status: DreamAction['status']
  ) => {
    const res = await fetch(`/api/memory/dream/actions/${encodeURIComponent(action.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      const data = await res.json();
      if (data.graph) setHybridMemory(data.graph);
      if (data.dreamStatus) setDreamStatus(data.dreamStatus);
    }
    if (status === 'executed') {
      setActiveTab('chat');
      await handleSendPrompt(action.suggestedPrompt);
    }
  };

  // --- MCP handlers ---
  const handleConnectMcp = async (id: string) => {
    const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}/connect`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      setMcpServers(data.servers || []);
    }
  };

  const handleDisconnectMcp = async (id: string) => {
    const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}/disconnect`, {
      method: 'POST',
    });
    if (res.ok) {
      const data = await res.json();
      setMcpServers(data.servers || []);
    }
  };

  const handleAddMcpServer = async (payload: {
    name: string;
    description: string;
    transport: McpTransportType;
    command?: string;
    args?: string;
    url?: string;
  }) => {
    const res = await fetch('/api/mcp/servers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo registrar el servidor MCP');
    setMcpServers(data.servers || []);
  };

  const handleRemoveMcpServer = async (id: string) => {
    const res = await fetch(`/api/mcp/servers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      setMcpServers(data.servers || []);
    }
  };

  const handleCallMcpTool = async (
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ) => {
    const res = await fetch('/api/mcp/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId, toolName, args }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error invocando herramienta MCP');
    // Refresh workspace files in case MCP downloaded or extracted something
    handleRefreshFiles('');
    return data as { isError: boolean; text: string };
  };

  // --- Laboratorio handlers ---
  const handleSelectLab = async (labId: string) => {
    const res = await fetch('/api/lab/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ labId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo cambiar de laboratorio');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
    setLiveTask(null);
    setLiveTaskTracesByRole({});
  };

  const handleGenerateLab = async (problemStatement: string, evaluatorModel: ModelId) => {
    const res = await fetch('/api/lab/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ problemStatement, evaluatorModel }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo generar el laboratorio');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
    if (data.dreamStatus) setDreamStatus(data.dreamStatus);
    setLiveTask(null);
    setLiveTaskTracesByRole({});
  };

  const handleCoordinateAudit = async (): Promise<string> => {
    const res = await fetch('/api/lab/coordinate', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error auditando canales');
    if (data.lab) setLab(data.lab);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
    if (data.dreamStatus) setDreamStatus(data.dreamStatus);
    return data.auditSummary || 'Auditoría completada.';
  };

  const handleUpdateLabRoleModel = async (
    roleId: string,
    assignedModel: ModelId,
    webLlmConfig?: WebLlmConfig
  ) => {
    const res = await fetch(`/api/lab/roles/${encodeURIComponent(roleId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assignedModel, webLlmConfig }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar el rol');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
  };

  const handleApplyDefaultModel = async (
    defaultModel: ModelId,
    parallelMode: 'paralelo' | 'secuencial',
    defaultWebLlmConfig?: WebLlmConfig
  ) => {
    const res = await fetch('/api/lab/default-model', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ defaultModel, parallelMode, defaultWebLlmConfig }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo aplicar el modelo por defecto');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
  };

  const handleRunLabTask = async (payload: {
    prompt: string;
    executionMode: 'paralelo' | 'secuencial';
    useDefaultModel: boolean;
    overrideDefaultModel?: ModelId;
    appendToScenes: boolean;
  }) => {
    if (isRunningLabTask) return;
    setIsRunningLabTask(true);
    setLiveTaskStatus('Planificando oleadas paralelas para el organigrama...');
    setLiveTaskTracesByRole({});

    try {
      const res = await fetch('/api/lab/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: 'Error de red' }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const evData = JSON.parse(dataStr);
          if (eventName === 'task_init' && evData.task) {
            setLiveTask(evData.task);
            if (evData.lab) setLab(evData.lab);
          } else if (eventName === 'architecture_ready' && evData.lab) {
            setLab(evData.lab);
          } else if (eventName === 'resources' && evData.resources) {
            setLab((prev) =>
              prev ? { ...prev, computerResources: evData.resources } : prev
            );
          } else if (eventName === 'activity' && evData.activity) {
            setLab((prev) =>
              prev
                ? {
                    ...prev,
                    activityStream: [
                      evData.activity,
                      ...(prev.activityStream || []),
                    ].slice(0, 120),
                  }
                : prev
            );
          } else if (eventName === 'status') {
            setLiveTaskStatus(evData.message || '');
          } else if (eventName === 'lane_update' && evData.lane) {
            setLiveTask((prev) =>
              prev
                ? {
                    ...prev,
                    lanes: prev.lanes.map((l) =>
                      l.roleId === evData.lane.roleId ? evData.lane : l
                    ),
                  }
                : prev
            );
          } else if (eventName === 'lane_trace' && evData.roleId && evData.trace) {
            setLiveTaskTracesByRole((prev) => {
              const existing = prev[evData.roleId] || [];
              const existsIdx = existing.findIndex((t) => t.id === evData.trace.id);
              const nextRoleTraces =
                existsIdx >= 0
                  ? existing.map((t, idx) => (idx === existsIdx ? evData.trace : t))
                  : [...existing, evData.trace];
              return { ...prev, [evData.roleId]: nextRoleTraces };
            });
          } else if (eventName === 'done') {
            if (evData.lab) setLab(evData.lab);
            if (evData.labs) setLabs(evData.labs);
            if (evData.task) setLiveTask(evData.task);
            if (evData.isolatedState) setLabWorkspaceState(evData.isolatedState);
            if (evData.hybridMemory) setHybridMemory(evData.hybridMemory);
            if (evData.dreamStatus) setDreamStatus(evData.dreamStatus);
            if (evData.files) setWorkspaceFiles(evData.files);
            fetch('/api/memories')
              .then((r) => r.json())
              .then((d) => d.memories && setMemories(d.memories))
              .catch(() => {});
          } else if (eventName === 'error') {
            throw new Error(evData.error || 'Error ejecutando tarea en paralelo');
          }
        }
      }
    } finally {
      setIsRunningLabTask(false);
      setLiveTaskStatus('');
    }
  };

  const handleUpdateLabScene = async (
    sceneId: string,
    patch: {
      humanStatus?: 'pendiente' | 'completada';
      humanNotes?: string;
      narrationScript?: string;
      cameraAnd3dSpec?: string;
      assignedRoleId?: string;
    }
  ) => {
    const res = await fetch(`/api/lab/scenes/${encodeURIComponent(sceneId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error guardando escena');
    if (data.lab) setLab(data.lab);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
  };

  const handleExecuteLabScene = async (payload: {
    sceneId: string;
    roleId?: string;
    model?: ModelId;
    webLlmConfig?: WebLlmConfig;
    extraInstruction?: string;
  }) => {
    if (isExecutingScene) return;
    setIsExecutingScene(true);
    setLiveSceneStatus('Iniciando especialista de escena...');
    setLiveSceneTraces([]);
    setLastSceneResponse('');
    try {
      const res = await fetch(
        `/api/lab/scenes/${encodeURIComponent(payload.sceneId)}/execute`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roleId: payload.roleId,
            model: payload.model,
            webLlmConfig: payload.webLlmConfig,
            extraInstruction: payload.extraInstruction,
          }),
        }
      );
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: 'Error de red' }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const evData = JSON.parse(dataStr);
          if (eventName === 'status') {
            setLiveSceneStatus(evData.message || '');
          } else if (eventName === 'tool_start') {
            setLiveSceneTraces((prev) => [...prev, evData.trace]);
          } else if (eventName === 'tool_result') {
            setLiveSceneTraces((prev) =>
              prev.map((t) => (t.id === evData.trace.id ? evData.trace : t))
            );
          } else if (eventName === 'done') {
            if (evData.lab) setLab(evData.lab);
            if (evData.isolatedState) setLabWorkspaceState(evData.isolatedState);
            if (evData.hybridMemory) setHybridMemory(evData.hybridMemory);
            if (evData.dreamStatus) setDreamStatus(evData.dreamStatus);
            if (evData.files) setWorkspaceFiles(evData.files);
            if (typeof evData.text === 'string') setLastSceneResponse(evData.text);
          } else if (eventName === 'error') {
            setLastSceneResponse(`Error: ${evData.error || 'Fallo al ejecutar escena'}`);
          }
        }
      }
    } catch (err) {
      setLastSceneResponse(err instanceof Error ? err.message : String(err));
    } finally {
      setIsExecutingScene(false);
      setLiveSceneStatus('');
    }
  };

  const handlePostLabChannelMessage = async (payload: {
    channelId: string;
    fromRoleId: string;
    kind: ChannelMessage['kind'];
    content: string;
  }) => {
    const res = await fetch('/api/lab/channels/message', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error enviando mensaje al canal');
    if (data.lab) setLab(data.lab);
  };

  const handlePlanLabTask = async (
    prompt: string,
    overrideDefaultModel?: ModelId
  ) => {
    const res = await fetch('/api/lab/tasks/plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, overrideDefaultModel }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo evaluar la complejidad de la tarea');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
    fetch('/api/memories')
      .then((r) => r.json())
      .then((d) => d.memories && setMemories(d.memories))
      .catch(() => {});
  };

  const handleManageLabTool = async (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ): Promise<{ exitCode: number | null; output: string }> => {
    const res = await fetch('/api/lab/tools/manage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ toolId, action }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error gestionando herramienta del laboratorio');
    if (data.lab) setLab(data.lab);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
    return {
      exitCode: typeof data.exitCode === 'number' ? data.exitCode : null,
      output: typeof data.output === 'string' ? data.output : '',
    };
  };

  const handleRefreshResources = async () => {
    const res = await fetch('/api/lab/resources');
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo consultar recursos de la computadora');
    if (data.lab) setLab(data.lab);
  };

  const handleCleanRenderCache = async (): Promise<string> => {
    const res = await fetch('/api/lab/resources/clean-cache', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo limpiar la caché temporal');
    if (data.lab) setLab(data.lab);
    return data.message || 'Caché temporal limpia.';
  };

  const handleRecordLabTacitLearning = async (payload: {
    kind: TacitKnowledgeEntry['kind'];
    roleId: string;
    sceneId?: string;
    title: string;
    learning: string;
    mitigationOrReuse: string;
  }) => {
    const res = await fetch('/api/lab/tacit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error grabando aprendizaje tácito');
    if (data.lab) setLab(data.lab);
    if (data.hybridMemory) setHybridMemory(data.hybridMemory);
  };

  const handleUpdateRolePlaybook = async (roleId: string, playbookMarkdown: string) => {
    const res = await fetch(`/api/lab/roles/${encodeURIComponent(roleId)}/playbook`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ playbookMarkdown }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error actualizando playbook del puesto');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
  };

  const handleRespawnTaskRole = async (taskId: string, roleId: string) => {
    const res = await fetch(`/api/lab/tasks/${encodeURIComponent(taskId)}/respawn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roleId }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error levantando instancia stateless');
    if (data.lab) setLab(data.lab);
    if (data.labs) setLabs(data.labs);
    if (data.files) setWorkspaceFiles(data.files);
    if (data.task) {
      setLiveTask((prev) => (prev && prev.id === data.task.id ? data.task : prev));
    }
  };

  const handleRunCognitiveDiagnostics = async (): Promise<CognitiveDiagnosticReport> => {
    const res = await fetch('/api/lab/diagnostics/run', { method: 'POST' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error ejecutando pruebas expertas');
    return data.report as CognitiveDiagnosticReport;
  };

  const handleRunStressBenchmarks = async (
    block?: StressBenchmarkBlockId
  ): Promise<StressBenchmarkSuiteReport> => {
    const res = await fetch('/api/lab/benchmarks/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(block ? { block } : {}),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error ejecutando benchmarks de estrés');
    return data.report as StressBenchmarkSuiteReport;
  };

  const handleSendLabChat = async (payload: {
    prompt: string;
    model?: ModelId;
    webLlmConfig?: Partial<WebLlmConfig>;
    roleId?: string;
  }) => {
    if (isRunningLabChat) return;
    setIsRunningLabChat(true);
    setLiveLabChatStatus('Ejecutando en la memoria aislada del laboratorio...');
    setLiveLabChatTraces([]);
    try {
      const res = await fetch('/api/lab/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...payload,
          enabledTools: activeSession?.enabledTools || { bash: true, memory: true, mcp: true },
        }),
      });
      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({ error: 'Error de red' }));
        throw new Error(errData.error || `HTTP ${res.status}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataStr = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const evData = JSON.parse(dataStr);
          if (eventName === 'status') {
            setLiveLabChatStatus(evData.message || '');
          } else if (eventName === 'tool_start') {
            setLiveLabChatTraces((prev) => [...prev, evData.trace]);
          } else if (eventName === 'tool_result') {
            setLiveLabChatTraces((prev) =>
              prev.map((t) => (t.id === evData.trace.id ? evData.trace : t))
            );
          } else if (eventName === 'done') {
            if (evData.lab) setLab(evData.lab);
            if (evData.isolatedState) setLabWorkspaceState(evData.isolatedState);
            if (evData.files) setWorkspaceFiles(evData.files);
          } else if (eventName === 'error') {
            throw new Error(evData.error || 'Error en chat del laboratorio');
          }
        }
      }
    } finally {
      setIsRunningLabChat(false);
      setLiveLabChatStatus('');
    }
  };

  const handleClearLabChat = async () => {
    const res = await fetch('/api/lab/chat', { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo limpiar chat del laboratorio');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleSaveLabMemory = async (payload: {
    key: string;
    category: string;
    content: string;
    tags: string[];
  }) => {
    const res = await fetch('/api/lab/memories', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar memoria del laboratorio');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleDeleteLabMemory = async (id: string) => {
    const res = await fetch(`/api/lab/memories/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo eliminar memoria del laboratorio');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleSaveLabIntel = async (payload: {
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
    autoSearchMissing?: boolean;
  }) => {
    const res = await fetch('/api/lab/intel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo guardar en el CRM del laboratorio');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
    return {
      searchAttempted: Boolean(data.searchAttempted),
      searchSummary: typeof data.searchSummary === 'string' ? data.searchSummary : undefined,
    };
  };

  const handleDeleteLabIntel = async (entityId: string) => {
    const res = await fetch(`/api/lab/intel/${encodeURIComponent(entityId)}`, {
      method: 'DELETE',
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo eliminar registro CRM');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleCreateLabIntelRelation = async (payload: {
    fromEntityId: string;
    toEntityId: string;
    relationType: LabIntelRelationType;
    note?: string;
  }) => {
    const res = await fetch('/api/lab/intel/relations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo crear relación CRM');
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleHireTaskRole = async (
    taskId: string,
    payload: {
      name?: string;
      title: string;
      specialty?: string;
      assignedModel?: ModelId;
      startSec?: number;
      durationSec?: number;
    }
  ) => {
    const res = await fetch(`/api/lab/tasks/${encodeURIComponent(taskId)}/hire`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo contratar rol temporal');
    if (data.lab) setLab(data.lab);
    if (data.task) setLiveTask((prev) => (prev && prev.id === data.task.id ? data.task : prev));
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleRemoveTaskHiredRole = async (taskId: string, roleId: string) => {
    const res = await fetch(
      `/api/lab/tasks/${encodeURIComponent(taskId)}/hire/${encodeURIComponent(roleId)}`,
      { method: 'DELETE' }
    );
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo retirar rol temporal');
    if (data.lab) setLab(data.lab);
    if (data.task) setLiveTask((prev) => (prev && prev.id === data.task.id ? data.task : prev));
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  const handleUpdateTaskTimeline = async (
    taskId: string,
    payload: {
      totalDurationSec: number;
      clips: LabTimelineClip[];
    }
  ) => {
    const res = await fetch(`/api/lab/tasks/${encodeURIComponent(taskId)}/timeline`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'No se pudo actualizar la línea de tiempo');
    if (data.lab) setLab(data.lab);
    if (data.task) setLiveTask((prev) => (prev && prev.id === data.task.id ? data.task : prev));
    if (data.isolatedState) setLabWorkspaceState(data.isolatedState);
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewSession={handleNewSession}
      />

      <div className="flex-1 flex min-h-0 overflow-hidden">
        <div className="hidden md:flex">
          <Sidebar
            sessions={sessions}
            activeSessionId={activeSession?.id || ''}
            onSelectSession={setActiveSessionId}
            onDeleteSession={handleDeleteSession}
            memoryCount={memories.length}
            workspaceFileCount={workspaceFiles.length}
            labScenesProgress={
              lab
                ? `${lab.scenes.filter((s) => s.status === 'validada').length}/${lab.scenes.length}`
                : '0/0'
            }
            mcpServers={mcpServers}
            enabledTools={
              activeSession?.enabledTools || { bash: true, memory: true, mcp: true }
            }
            onToggleTool={handleToggleTool}
            onNavigateTab={setActiveTab}
          />
        </div>

        <main className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
          {loadingInitial || !activeSession ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-500">
              Cargando espacio de trabajo...
            </div>
          ) : activeTab === 'chat' ? (
            <ChatWorkspace
              session={activeSession}
              isRunning={isRunningPrompt}
              liveStatus={liveStatus}
              liveTraces={liveTraces}
              onSendPrompt={handleSendPrompt}
              onUpdateModel={(model: ModelId) =>
                updateActiveSessionConfig(
                  isWebModelId(model)
                    ? {
                        model,
                        webLlmConfig: resolveDefaultWebConfigForModel(
                          model,
                          activeSession.webLlmConfig
                        ),
                      }
                    : { model }
                )
              }
              onUpdateWebLlmConfig={(webLlmConfig: WebLlmConfig) =>
                updateActiveSessionConfig({ webLlmConfig })
              }
              onUpdateSystemInstruction={(systemInstruction: string) =>
                updateActiveSessionConfig({ systemInstruction })
              }
            />
          ) : activeTab === 'lab' ? (
            <LabView
              lab={lab}
              labs={labs}
              isolatedState={labWorkspaceState}
              isExecutingScene={isExecutingScene}
              liveSceneStatus={liveSceneStatus}
              liveSceneTraces={liveSceneTraces}
              lastSceneResponse={lastSceneResponse}
              isRunningLabTask={isRunningLabTask}
              liveTask={liveTask}
              liveTaskStatus={liveTaskStatus}
              liveTaskTracesByRole={liveTaskTracesByRole}
              isRunningLabChat={isRunningLabChat}
              liveLabChatStatus={liveLabChatStatus}
              liveLabChatTraces={liveLabChatTraces}
              onSelectLab={handleSelectLab}
              onGenerateLab={handleGenerateLab}
              onCoordinateAudit={handleCoordinateAudit}
              onUpdateRoleModel={handleUpdateLabRoleModel}
              onApplyDefaultModel={handleApplyDefaultModel}
              onPlanLabTask={handlePlanLabTask}
              onManageTool={handleManageLabTool}
              onRefreshResources={handleRefreshResources}
              onCleanRenderCache={handleCleanRenderCache}
              onRunLabTask={handleRunLabTask}
              onExecuteScene={handleExecuteLabScene}
              onUpdateScene={handleUpdateLabScene}
              onPostChannelMessage={handlePostLabChannelMessage}
              onRecordTacitLearning={handleRecordLabTacitLearning}
              onUpdateRolePlaybook={handleUpdateRolePlaybook}
              onRespawnTaskRole={handleRespawnTaskRole}
              onRunCognitiveDiagnostics={handleRunCognitiveDiagnostics}
              onRunStressBenchmarks={handleRunStressBenchmarks}
              onSendLabChat={handleSendLabChat}
              onClearLabChat={handleClearLabChat}
              onSaveLabMemory={handleSaveLabMemory}
              onDeleteLabMemory={handleDeleteLabMemory}
              onSaveLabIntel={handleSaveLabIntel}
              onDeleteLabIntel={handleDeleteLabIntel}
              onCreateLabIntelRelation={handleCreateLabIntelRelation}
              onHireTaskRole={handleHireTaskRole}
              onRemoveHiredRole={handleRemoveTaskHiredRole}
              onUpdateTimeline={handleUpdateTaskTimeline}
            />
          ) : activeTab === 'bash' ? (
            <BashTerminalView
              history={bashHistory}
              files={workspaceFiles}
              workspaceDir={workspaceDir}
              onRunCommand={handleRunBash}
              onRefreshFiles={handleRefreshFiles}
              onDeleteFile={handleDeleteFile}
            />
          ) : activeTab === 'memory' ? (
            <MemoryView
              memories={memories}
              hybridMemory={hybridMemory}
              dreamStatus={dreamStatus}
              onSaveMemory={handleSaveMemory}
              onDeleteMemory={handleDeleteMemory}
              onSaveGraphNode={handleSaveGraphNode}
              onCreateGraphEdge={handleCreateGraphEdge}
              onTriggerDream={handleTriggerDream}
              onUpdateDreamAction={handleUpdateDreamAction}
            />
          ) : (
            <McpServersView
              servers={mcpServers}
              onConnect={handleConnectMcp}
              onDisconnect={handleDisconnectMcp}
              onAddServer={handleAddMcpServer}
              onRemoveServer={handleRemoveMcpServer}
              onCallTool={handleCallMcpTool}
            />
          )}
        </main>
      </div>
    </div>
  );
}

import {
  Activity,
  Building2,
  Clapperboard,
  Cpu,
  GitFork,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { WEB_MODEL_PRESETS } from '../lib/labEngine';
import type {
  ChannelMessage,
  CognitiveDiagnosticReport,
  LabEnterprise,
  LabIntelEntityKind,
  LabIntelRelationType,
  LabIsolatedMemoryState,
  LabSummaryItem,
  LabTaskRun,
  LabTimelineClip,
  ModelId,
  StressBenchmarkBlockId,
  StressBenchmarkSuiteReport,
  TacitKnowledgeEntry,
  ToolExecutionTrace,
  WebLlmConfig,
} from '../types';
import { LabMarketAndOrg } from './LabMarketAndOrg';
import { LabSceneStudio } from './LabSceneStudio';
import { LabTasksPanel } from './LabTasksPanel';

interface LabViewProps {
  lab: LabEnterprise | null;
  labs: LabSummaryItem[];
  isExecutingScene: boolean;
  liveSceneStatus: string;
  liveSceneTraces: ToolExecutionTrace[];
  lastSceneResponse: string;
  isRunningLabTask: boolean;
  liveTask: LabTaskRun | null;
  liveTaskStatus: string;
  liveTaskTracesByRole: Record<string, ToolExecutionTrace[]>;
  onSelectLab: (labId: string) => Promise<void>;
  onGenerateLab: (problemStatement: string, evaluatorModel: ModelId) => Promise<void>;
  onCoordinateAudit: () => Promise<string>;
  onUpdateRoleModel: (
    roleId: string,
    model: ModelId,
    webLlmConfig?: WebLlmConfig
  ) => Promise<void>;
  onApplyDefaultModel: (
    defaultModel: ModelId,
    parallelMode: 'paralelo' | 'secuencial',
    defaultWebLlmConfig?: WebLlmConfig
  ) => Promise<void>;
  onPlanLabTask: (prompt: string, overrideDefaultModel?: ModelId) => Promise<void>;
  onManageTool: (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ) => Promise<{ exitCode: number | null; output: string }>;
  onRefreshResources: () => Promise<void>;
  onCleanRenderCache: () => Promise<string>;
  onRunLabTask: (payload: {
    prompt: string;
    executionMode: 'paralelo' | 'secuencial';
    useDefaultModel: boolean;
    overrideDefaultModel?: ModelId;
    appendToScenes: boolean;
  }) => Promise<void>;
  onExecuteScene: (payload: {
    sceneId: string;
    roleId?: string;
    model?: ModelId;
    webLlmConfig?: WebLlmConfig;
    extraInstruction?: string;
  }) => Promise<void>;
  onUpdateScene: (
    sceneId: string,
    patch: {
      humanStatus?: 'pendiente' | 'completada';
      humanNotes?: string;
      narrationScript?: string;
      cameraAnd3dSpec?: string;
      assignedRoleId?: string;
    }
  ) => Promise<void>;
  onPostChannelMessage: (payload: {
    channelId: string;
    fromRoleId: string;
    kind: ChannelMessage['kind'];
    content: string;
  }) => Promise<void>;
  onRecordTacitLearning: (payload: {
    kind: TacitKnowledgeEntry['kind'];
    roleId: string;
    sceneId?: string;
    title: string;
    learning: string;
    mitigationOrReuse: string;
  }) => Promise<void>;
  onUpdateRolePlaybook?: (roleId: string, playbookMarkdown: string) => Promise<void>;
  onRespawnTaskRole?: (taskId: string, roleId: string) => Promise<void>;
  onRunCognitiveDiagnostics?: () => Promise<CognitiveDiagnosticReport>;
  onRunStressBenchmarks?: (block?: StressBenchmarkBlockId) => Promise<StressBenchmarkSuiteReport>;
  isolatedState?: LabIsolatedMemoryState | null;
  isRunningLabChat?: boolean;
  liveLabChatStatus?: string;
  liveLabChatTraces?: ToolExecutionTrace[];
  onSendLabChat?: (payload: {
    prompt: string;
    model?: ModelId;
    webLlmConfig?: Partial<WebLlmConfig>;
    roleId?: string;
  }) => Promise<void>;
  onClearLabChat?: () => Promise<void>;
  onSaveLabMemory?: (payload: {
    key: string;
    category: string;
    content: string;
    tags: string[];
  }) => Promise<void>;
  onDeleteLabMemory?: (id: string) => Promise<void>;
  onSaveLabIntel?: (payload: {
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
  }) => Promise<{ searchAttempted?: boolean; searchSummary?: string }>;
  onDeleteLabIntel?: (entityId: string) => Promise<void>;
  onCreateLabIntelRelation?: (payload: {
    fromEntityId: string;
    toEntityId: string;
    relationType: LabIntelRelationType;
    note?: string;
  }) => Promise<void>;
  onHireTaskRole?: (
    taskId: string,
    payload: {
      name?: string;
      title: string;
      specialty?: string;
      assignedModel?: ModelId;
      startSec?: number;
      durationSec?: number;
    }
  ) => Promise<void>;
  onRemoveHiredRole?: (taskId: string, roleId: string) => Promise<void>;
  onUpdateTimeline?: (
    taskId: string,
    payload: {
      totalDurationSec: number;
      clips: LabTimelineClip[];
    }
  ) => Promise<void>;
}

type LabSubTab = 'identity' | 'org' | 'tasks' | 'scenes' | 'comms';

export function LabView({
  lab,
  labs,
  isExecutingScene,
  liveSceneStatus,
  liveSceneTraces,
  lastSceneResponse,
  isRunningLabTask,
  liveTask,
  liveTaskStatus,
  liveTaskTracesByRole,
  onSelectLab,
  onGenerateLab,
  onCoordinateAudit,
  onUpdateRoleModel,
  onApplyDefaultModel,
  onPlanLabTask,
  onManageTool,
  onRefreshResources,
  onCleanRenderCache,
  onRunLabTask,
  onExecuteScene,
  onUpdateScene,
  onPostChannelMessage,
  onRecordTacitLearning,
  onUpdateRolePlaybook,
  onRespawnTaskRole,
  onRunCognitiveDiagnostics,
  onRunStressBenchmarks,
  isolatedState = null,
  isRunningLabChat = false,
  liveLabChatStatus = '',
  liveLabChatTraces = [],
  onSendLabChat,
  onClearLabChat,
  onSaveLabMemory,
  onDeleteLabMemory,
  onSaveLabIntel,
  onDeleteLabIntel,
  onCreateLabIntelRelation,
  onHireTaskRole,
  onRemoveHiredRole,
  onUpdateTimeline,
}: LabViewProps) {
  const [subTab, setSubTab] = useState<LabSubTab>('identity');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [problemInput, setProblemInput] = useState(
    'Crear un laboratorio-empresa de producción de videos científicos en 3D escena a escena con voz en off real y asignaciones humanas.'
  );
  const [evaluatorModel, setEvaluatorModel] = useState<ModelId>('gemini-4-hydrogen');
  const [generatingLab, setGeneratingLab] = useState(false);
  const [labError, setLabError] = useState<string | null>(null);
  const [auditing, setAuditing] = useState(false);
  const [auditBanner, setAuditBanner] = useState<string | null>(null);

  const isArchitectureReady = lab?.architectureReady !== false;

  useEffect(() => {
    if (lab && lab.architectureReady === false && subTab === 'org') {
      setSubTab('tasks');
    }
  }, [lab?.id, lab?.architectureReady, subTab]);

  const handleCreateLab = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!problemInput.trim()) {
      setLabError('Describe el problema o empresa que deseas evaluar y construir.');
      return;
    }
    setGeneratingLab(true);
    setLabError(null);
    try {
      await onGenerateLab(problemInput.trim(), evaluatorModel);
      setShowCreateModal(false);
      setSubTab('identity');
    } catch (err) {
      setLabError(err instanceof Error ? err.message : String(err));
    } finally {
      setGeneratingLab(false);
    }
  };

  const handleRunAudit = async () => {
    setAuditing(true);
    setLabError(null);
    try {
      const msg = await onCoordinateAudit();
      setAuditBanner(msg);
    } catch (err) {
      setLabError(err instanceof Error ? err.message : String(err));
    } finally {
      setAuditing(false);
    }
  };

  if (!lab) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Cargando laboratorio autónomo...
      </div>
    );
  }

  const validatedCount = lab.scenes.filter((s) => s.status === 'validada').length;

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-slate-50 overflow-hidden">
      {/* Header Bar */}
      <div className="px-4 sm:px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            {labs.length > 1 ? (
              <select
                aria-label="Cambiar laboratorio activo"
                value={lab.id}
                onChange={(e) => onSelectLab(e.target.value)}
                className="text-base font-semibold text-slate-900 bg-slate-50 border border-slate-200 rounded-lg px-2 py-0.5 max-w-xs"
              >
                {labs.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            ) : (
              <h1 className="text-base font-semibold text-slate-900 truncate">
                {lab.brand.name}
              </h1>
            )}
            <span className="text-slate-300" aria-hidden="true">·</span>
            <span className="text-xs font-mono text-blue-700 tabular-nums whitespace-nowrap">
              Complejidad {lab.complexity.score}/100 ({lab.complexity.tier})
            </span>
          </div>
          <p className="text-xs text-slate-500 truncate tabular-nums">
            LLM por defecto: {lab.defaultModel || lab.orgChart[0]?.assignedModel} ·{' '}
            {lab.orgChart.length} especialistas · {validatedCount}/{lab.scenes.length} escenas validadas
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('tasks')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Nueva tarea / Video</span>
          </button>

          <button
            type="button"
            onClick={handleRunAudit}
            disabled={auditing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {auditing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
            )}
            <span>{auditing ? 'Auditando...' : 'Auditar canales'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Crear laboratorio</span>
          </button>
        </div>
      </div>

      {/* Sub-navigation bar */}
      <div className="px-3 sm:px-6 py-2 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('identity')}
            aria-pressed={subTab === 'identity'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'identity'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Identidad y Mercado</span>
          </button>

          {isArchitectureReady && (
            <button
              type="button"
              onClick={() => setSubTab('org')}
              aria-pressed={subTab === 'org'}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'org'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitFork className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Organigrama y Arquitectura</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setSubTab('tasks')}
            aria-pressed={subTab === 'tasks'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'tasks'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Tareas en Paralelo ({lab.tasks?.length || 0})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('scenes')}
            aria-pressed={subTab === 'scenes'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'scenes'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Escena por Escena 3D ({lab.scenes.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('comms')}
            aria-pressed={subTab === 'comms'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subTab === 'comms'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Chat, Agentes y Memoria ({(lab.activityStream?.length || 0) + lab.channelMessages.length})
            </span>
          </button>
        </div>
        {!isArchitectureReady && (
          <span className="text-[11px] text-amber-700 whitespace-nowrap shrink-0">
            Evalúa una tarea en &ldquo;Tareas en Paralelo&rdquo; para desbloquear Organigrama y Arquitectura
          </span>
        )}
      </div>

      {auditBanner && (
        <div className="px-6 py-2 bg-emerald-50 border-b border-emerald-200 flex items-center justify-between gap-3 text-xs text-emerald-900 shrink-0">
          <div className="flex items-center gap-2">
            <Activity className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>{auditBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setAuditBanner(null)}
            aria-label="Cerrar aviso de auditoría"
            className="text-emerald-700 hover:text-emerald-950 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {labError && (
        <div className="px-6 py-2 bg-red-50 border-b border-red-200 text-xs text-red-700 shrink-0">
          {labError}
        </div>
      )}

      {/* Main Sub-Tab Viewport */}
      {subTab === 'identity' || (subTab === 'org' && isArchitectureReady) ? (
        <LabMarketAndOrg
          mode={subTab === 'org' ? 'org' : 'identity'}
          lab={lab}
          onUpdateRoleModel={onUpdateRoleModel}
          onApplyDefaultModel={onApplyDefaultModel}
          onManageTool={onManageTool}
          onRefreshResources={onRefreshResources}
          onCleanRenderCache={onCleanRenderCache}
          onUpdateRolePlaybook={onUpdateRolePlaybook}
        />
      ) : subTab === 'tasks' || (subTab === 'org' && !isArchitectureReady) ? (
        <LabTasksPanel
          lab={lab}
          isRunningTask={isRunningLabTask}
          liveTask={liveTask}
          liveTaskStatus={liveTaskStatus}
          liveTaskTracesByRole={liveTaskTracesByRole}
          onPlanTask={onPlanLabTask}
          onOpenOrgTab={() => setSubTab('org')}
          onManageTool={onManageTool}
          onRefreshResources={onRefreshResources}
          onCleanRenderCache={onCleanRenderCache}
          onRunTask={onRunLabTask}
          onRespawnTaskRole={onRespawnTaskRole}
          onRunCognitiveDiagnostics={onRunCognitiveDiagnostics}
          onRunStressBenchmarks={onRunStressBenchmarks}
          onHireTaskRole={onHireTaskRole}
          onRemoveHiredRole={onRemoveHiredRole}
          onUpdateTimeline={onUpdateTimeline}
        />
      ) : (
        <LabSceneStudio
          mode={subTab === 'comms' ? 'comms' : 'scenes'}
          lab={lab}
          isolatedState={isolatedState}
          isExecutingScene={isExecutingScene}
          liveSceneStatus={liveSceneStatus}
          liveSceneTraces={liveSceneTraces}
          lastSceneResponse={lastSceneResponse}
          isRunningLabChat={isRunningLabChat}
          liveLabChatStatus={liveLabChatStatus}
          liveLabChatTraces={liveLabChatTraces}
          onExecuteScene={onExecuteScene}
          onUpdateScene={onUpdateScene}
          onPostChannelMessage={onPostChannelMessage}
          onRecordTacitLearning={onRecordTacitLearning}
          onSendLabChat={onSendLabChat}
          onClearLabChat={onClearLabChat}
          onSaveLabMemory={onSaveLabMemory}
          onDeleteLabMemory={onDeleteLabMemory}
          onSaveLabIntel={onSaveLabIntel}
          onDeleteLabIntel={onDeleteLabIntel}
          onCreateLabIntelRelation={onCreateLabIntelRelation}
        />
      )}

      {/* Create / Evaluate New Enterprise Lab Modal */}
      {showCreateModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-lab-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl bg-white border border-slate-200 rounded-xl shadow-lg p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 id="create-lab-title" className="text-base font-semibold text-slate-900">
                  Evaluar problema y generar laboratorio con IA
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  El modelo seleccionado evaluará la complejidad, investigará mercado y comentarios reales en la web, elegirá la metodología y armará organigrama, canales y escenas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Cerrar ventana"
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleCreateLab} className="space-y-4">
              <div>
                <label
                  htmlFor="lab-evaluator-model"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Modelo evaluador (Qwen local o Gemini por API)
                </label>
                <select
                  id="lab-evaluator-model"
                  value={evaluatorModel}
                  onChange={(e) => setEvaluatorModel(e.target.value as ModelId)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <optgroup label="Por API">
                    <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (API)</option>
                    <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (API)</option>
                  </optgroup>
                  <optgroup label="Modelos Locales">
                    <option value="local-qwen3.5-2b-heretic">Qwen 3.5 2B Heretic (Local)</option>
                    <option value="local-qwen2.5-1.5b">Qwen 2.5 1.5B (Local)</option>
                  </optgroup>
                  <optgroup label="Vía Web (Navegador + Gobernanza PC)">
                    {WEB_MODEL_PRESETS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label
                  htmlFor="lab-problem-input"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Problema o empresa/laboratorio a diseñar
                </label>
                <textarea
                  id="lab-problem-input"
                  rows={4}
                  value={problemInput}
                  onChange={(e) => setProblemInput(e.target.value)}
                  placeholder="Describe el reto, dominio, entregables y grado de participación humana..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={generatingLab || !problemInput.trim()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  {generatingLab && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  )}
                  <span>
                    {generatingLab
                      ? 'Evaluando e investigando web...'
                      : 'Evaluar y generar laboratorio'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

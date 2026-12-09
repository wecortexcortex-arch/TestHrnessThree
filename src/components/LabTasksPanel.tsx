import {
  Activity,
  CheckCircle2,
  Clapperboard,
  Compass,
  Cpu,
  Download,
  ExternalLink,
  GitFork,
  HardDrive,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { isLocalModelId, planParallelExecutionWaves } from '../lib/labEngine';
import type {
  CognitiveDiagnosticReport,
  LabEnterprise,
  LabTaskLaneStatus,
  LabTaskRun,
  LabTimelineClip,
  ModelId,
  StressBenchmarkBlockId,
  StressBenchmarkSuiteReport,
  ToolExecutionTrace,
} from '../types';
import { LabBenchmarksSection } from './LabBenchmarksSection';
import { LabTimelineEditor } from './LabTimelineEditor';
import { WorkspaceMediaPreview } from './WorkspaceMediaPreview';

interface LabTasksPanelProps {
  lab: LabEnterprise;
  isRunningTask: boolean;
  liveTask: LabTaskRun | null;
  liveTaskStatus: string;
  liveTaskTracesByRole: Record<string, ToolExecutionTrace[]>;
  onPlanTask: (prompt: string, overrideDefaultModel?: ModelId) => Promise<void>;
  onOpenOrgTab: () => void;
  onManageTool: (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ) => Promise<{ exitCode: number | null; output: string }>;
  onRefreshResources: () => Promise<void>;
  onCleanRenderCache: () => Promise<string>;
  onRunTask: (payload: {
    prompt: string;
    executionMode: 'paralelo' | 'secuencial';
    useDefaultModel: boolean;
    overrideDefaultModel?: ModelId;
    appendToScenes: boolean;
  }) => Promise<void>;
  onRespawnTaskRole?: (taskId: string, roleId: string) => Promise<void>;
  onRunCognitiveDiagnostics?: () => Promise<CognitiveDiagnosticReport>;
  onRunStressBenchmarks?: (block?: StressBenchmarkBlockId) => Promise<StressBenchmarkSuiteReport>;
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

function getLaneStatusStyle(status: LabTaskLaneStatus): {
  label: string;
  textClass: string;
  borderClass: string;
} {
  switch (status) {
    case 'completada':
      return {
        label: 'Completada',
        textClass: 'text-emerald-700',
        borderClass: 'border-emerald-200',
      };
    case 'ejecutando':
      return {
        label: 'Trabajando...',
        textClass: 'text-blue-700',
        borderClass: 'border-blue-300',
      };
    case 'error':
      return {
        label: 'Con error',
        textClass: 'text-red-700',
        borderClass: 'border-red-200',
      };
    default:
      return {
        label: 'En espera',
        textClass: 'text-slate-500',
        borderClass: 'border-slate-200',
      };
  }
}

export function LabTasksPanel({
  lab,
  isRunningTask,
  liveTask,
  liveTaskStatus,
  liveTaskTracesByRole,
  onPlanTask,
  onOpenOrgTab,
  onManageTool,
  onRefreshResources,
  onCleanRenderCache,
  onRunTask,
  onRespawnTaskRole,
  onRunCognitiveDiagnostics,
  onRunStressBenchmarks,
  onHireTaskRole,
  onRemoveHiredRole,
  onUpdateTimeline,
}: LabTasksPanelProps) {
  const [prompt, setPrompt] = useState(
    'Genera un nuevo video científico 3D vertical sobre cómo viaja un impulso eléctrico entre neuronas (sinapsis 3D) con voz en off en español y escena de cierre.'
  );
  const [executionMode, setExecutionMode] = useState<'paralelo' | 'secuencial'>(
    lab.parallelMode || 'paralelo'
  );
  const [useDefaultModel, setUseDefaultModel] = useState(true);
  const [appendToScenes, setAppendToScenes] = useState(true);
  const [selectedPastTaskId, setSelectedPastTaskId] = useState<string>('');
  const [taskError, setTaskError] = useState<string | null>(null);
  const [planningTask, setPlanningTask] = useState(false);
  const [planMessage, setPlanMessage] = useState<string | null>(null);
  const [refreshingHw, setRefreshingHw] = useState(false);
  const [cleaningCache, setCleaningCache] = useState(false);
  const [hwNotice, setHwNotice] = useState<string | null>(null);
  const [toolBusyId, setToolBusyId] = useState<string | null>(null);
  const [respawningRoleId, setRespawningRoleId] = useState<string | null>(null);
  const [runningDiagnostics, setRunningDiagnostics] = useState(false);
  const [diagnosticReport, setDiagnosticReport] = useState<CognitiveDiagnosticReport | null>(null);

  const defaultModel = lab.defaultModel || lab.orgChart[0]?.assignedModel || 'gemini-4-hydrogen';

  const plannedWaves = useMemo(
    () =>
      planParallelExecutionWaves(
        lab.orgChart,
        useDefaultModel ? defaultModel : undefined
      ),
    [lab.orgChart, useDefaultModel, defaultModel]
  );

  const pastTasks = lab.tasks || [];
  const displayedTask: LabTaskRun | null = useMemo(() => {
    if (liveTask) return liveTask;
    if (selectedPastTaskId) {
      return pastTasks.find((t) => t.id === selectedPastTaskId) || pastTasks[0] || null;
    }
    return pastTasks[0] || null;
  }, [liveTask, pastTasks, selectedPastTaskId]);

  const handlePlanOnly = async () => {
    if (!prompt.trim() || planningTask || isRunningTask) return;
    setPlanningTask(true);
    setTaskError(null);
    setPlanMessage(null);
    try {
      await onPlanTask(prompt.trim(), useDefaultModel ? defaultModel : undefined);
      setPlanMessage(
        'El cerebro LLM evaluó tu tarea tal cual la enviaste, calculó los recursos de tu computadora y actualizó organigrama, arquitectura y paquetes a usar/instalar/desinstalar.'
      );
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setPlanningTask(false);
    }
  };

  const handleRefreshHw = async () => {
    if (refreshingHw) return;
    setRefreshingHw(true);
    setHwNotice(null);
    try {
      await onRefreshResources();
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshingHw(false);
    }
  };

  const handleCleanCache = async () => {
    if (cleaningCache) return;
    setCleaningCache(true);
    setHwNotice(null);
    try {
      const msg = await onCleanRenderCache();
      setHwNotice(msg);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setCleaningCache(false);
    }
  };

  const handleToolQuickAction = async (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ) => {
    if (toolBusyId) return;
    setToolBusyId(toolId);
    setHwNotice(null);
    try {
      const res = await onManageTool(toolId, action);
      setHwNotice(`[exit ${res.exitCode}] ${res.output.slice(0, 180)}`);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setToolBusyId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || isRunningTask) return;
    setTaskError(null);
    setPlanMessage(null);
    try {
      await onRunTask({
        prompt: prompt.trim(),
        executionMode,
        useDefaultModel,
        overrideDefaultModel: useDefaultModel ? defaultModel : undefined,
        appendToScenes,
      });
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRespawnLane = async (taskId: string, roleId: string) => {
    if (!onRespawnTaskRole || respawningRoleId || isRunningTask) return;
    setRespawningRoleId(roleId);
    setTaskError(null);
    try {
      await onRespawnTaskRole(taskId, roleId);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setRespawningRoleId(null);
    }
  };

  const handleRunDiagnostics = async () => {
    if (!onRunCognitiveDiagnostics || runningDiagnostics) return;
    setRunningDiagnostics(true);
    setTaskError(null);
    try {
      const rep = await onRunCognitiveDiagnostics();
      setDiagnosticReport(rep);
    } catch (err) {
      setTaskError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDiagnostics(false);
    }
  };

  const res = lab.computerResources;
  const externalTools = lab.engineering.externalTools || [];

  return (
    <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
      {/* Task Assignment Composer */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Asignar nueva tarea al laboratorio (el cerebro LLM decide sin filtros)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Tu instrucción se envía tal cual al cerebro LLM activo para decidir complejidad, roles expertos, arquitectura, qué instalar/desinstalar y qué recursos usar de tu computadora (Identidad y Mercado permanecen intactos).
            </p>
          </div>
          <span className="text-xs font-mono text-slate-600 tabular-nums shrink-0">
            {lab.orgChart.length} especialistas
          </span>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="lab-new-task-prompt"
              className="block text-xs font-medium text-slate-700 mb-1"
            >
              Instrucción de nueva tarea o nuevo video 3D
            </label>
            <textarea
              id="lab-new-task-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ej. Genera un video 3D explicando la replicación del ADN en 9:16 con voz en off española..."
              className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="task-exec-mode"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Coordinación de agentes
              </label>
              <select
                id="task-exec-mode"
                value={executionMode}
                onChange={(e) =>
                  setExecutionMode(e.target.value as 'paralelo' | 'secuencial')
                }
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="paralelo">
                  En paralelo (todos los puestos a la vez)
                </option>
                <option value="secuencial">
                  Secuencial (puesto por puesto con relevo)
                </option>
              </select>
            </div>

            <div>
              <label
                htmlFor="task-model-strategy"
                className="block text-xs font-medium text-slate-700 mb-1"
              >
                Modelo LLM para esta tarea
              </label>
              <select
                id="task-model-strategy"
                value={useDefaultModel ? 'default_compartido' : 'por_puesto'}
                onChange={(e) =>
                  setUseDefaultModel(e.target.value === 'default_compartido')
                }
                className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <option value="default_compartido">
                  Usar LLM por defecto en todos ({defaultModel})
                </option>
                <option value="por_puesto">
                  Respetar el LLM propio de cada puesto
                </option>
              </select>
            </div>

            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={appendToScenes}
                  onChange={(e) => setAppendToScenes(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>Añadir entrega a Escena por Escena 3D</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex items-start gap-2 text-xs text-slate-600 max-w-2xl">
              <Cpu className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                <strong className="font-medium text-slate-800">Plan de concurrencia:</strong>{' '}
                {plannedWaves.summary}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handlePlanOnly}
                disabled={planningTask || isRunningTask || !prompt.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {planningTask ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Compass className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                )}
                <span>
                  {planningTask
                    ? 'Evaluando complejidad...'
                    : 'Evaluar complejidad y diseñar arquitectura'}
                </span>
              </button>

              <button
                type="submit"
                disabled={isRunningTask || !prompt.trim()}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {isRunningTask ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                )}
                <span>
                  {isRunningTask
                    ? 'Equipo trabajando en paralelo...'
                    : executionMode === 'paralelo'
                      ? 'Lanzar tarea en paralelo'
                      : 'Lanzar tarea secuencial'}
                </span>
              </button>
            </div>
          </div>
        </form>

        {(planMessage || lab.architectureReady !== false) && (
          <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5 text-emerald-950">
              <div className="font-semibold">
                Complejidad {lab.complexity.score}/100 ({lab.complexity.tier}) · Metodología:{' '}
                {lab.complexity.methodology.name}
              </div>
              <div className="text-[11px] text-emerald-800">
                {planMessage ||
                  `${lab.orgChart.length} especialistas activos · ${
                    lab.engineering.externalTools?.length || 0
                  } programas/conectores configurados · ${
                    lab.engineering.measurementTools?.length || 0
                  } herramientas de medición`}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenOrgTab}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100 cursor-pointer shrink-0"
            >
              <GitFork className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Ver Organigrama y Arquitectura</span>
            </button>
          </div>
        )}

        {taskError && (
          <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
            {taskError}
          </div>
        )}
      </section>

      {/* Live Computer Resources & Planned Installs / Uninstalls */}
      {res && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-blue-600" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Recursos de tu computadora e instalaciones del laboratorio
                </h3>
                <p className="text-xs text-slate-500">
                  Cerebro activo: <span className="font-mono text-slate-800">{res.llmBrainActive}</span> · Voz:{' '}
                  <span className="font-mono text-slate-800">{res.ttsEngineActive}</span>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRefreshHw}
                disabled={refreshingHw}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshingHw ? 'animate-spin' : ''}`} />
                <span>Actualizar recursos</span>
              </button>
              <button
                type="button"
                onClick={handleCleanCache}
                disabled={cleaningCache}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg hover:bg-amber-100 disabled:opacity-50 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Limpiar caché render</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">CPU ({res.cpuCores} núcleos)</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                Carga 1m: {res.loadAvg1m}
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Memoria RAM</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                {res.ramFreeGb} / {res.ramTotalGb} GB libre ({res.ramUsedPercent}% uso)
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Disco workspace</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                {res.diskFreeGb} / {res.diskTotalGb} GB libre
              </div>
            </div>
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Caché $TMPDIR · Renders</div>
              <div className="font-mono font-semibold text-slate-900 mt-0.5 tabular-nums">
                {(res.tmpCacheBytes / (1024 * 1024)).toFixed(1)} MB · {res.activeRenderProcesses}/{res.maxParallelRenders} activos
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="p-3 bg-blue-50/60 border border-blue-200/80 rounded-lg space-y-1">
              <div className="font-semibold text-blue-950">
                Qué va a instalar / preparar ({res.plannedInstalls.length})
              </div>
              {res.plannedInstalls.length > 0 ? (
                <ul className="space-y-1 text-blue-900">
                  {res.plannedInstalls.map((it, idx) => (
                    <li key={idx}>• {it}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-blue-800">
                  Ninguna instalación pendiente (todo el software base requerido ya está listo).
                </div>
              )}
            </div>

            <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1">
              <div className="font-semibold text-slate-900">
                Qué va a desinstalar / limpiar ({res.plannedUninstalls.length})
              </div>
              {res.plannedUninstalls.length > 0 ? (
                <ul className="space-y-1 text-slate-700">
                  {res.plannedUninstalls.map((it, idx) => (
                    <li key={idx}>• {it}</li>
                  ))}
                </ul>
              ) : (
                <div className="text-slate-600">
                  Se limpia únicamente caché temporal $TMPDIR/hyperframes-extract-cache-* tras cada render.
                </div>
              )}
            </div>
          </div>

          {externalTools.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-xs font-semibold text-slate-800">
                Programas externos y paquetes detectados ({externalTools.length})
              </div>
              <div className="flex flex-wrap gap-2">
                {externalTools.map((tool) => (
                  <div
                    key={tool.id}
                    className="inline-flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px]"
                  >
                    <span className="font-medium text-slate-900">{tool.name}</span>
                    <span
                      className={`font-mono ${
                        tool.status === 'instalado'
                          ? 'text-emerald-700'
                          : tool.status === 'desinstalado'
                            ? 'text-slate-400'
                            : 'text-amber-700'
                      }`}
                    >
                      [{tool.status}]
                    </span>
                    {tool.installCommand && tool.status !== 'instalado' && (
                      <button
                        type="button"
                        disabled={toolBusyId === tool.id}
                        onClick={() => handleToolQuickAction(tool.id, 'install')}
                        className="inline-flex items-center gap-0.5 text-blue-700 hover:underline cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        <span>Instalar</span>
                      </button>
                    )}
                    {tool.uninstallCommand && tool.status === 'instalado' && (
                      <button
                        type="button"
                        disabled={toolBusyId === tool.id}
                        onClick={() => handleToolQuickAction(tool.id, 'uninstall')}
                        className="inline-flex items-center gap-0.5 text-red-700 hover:underline cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Desinstalar</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {hwNotice && (
            <div className="p-2.5 bg-slate-900 text-emerald-300 font-mono text-[11px] rounded-lg">
              {hwNotice}
            </div>
          )}
        </section>
      )}

      {/* Active / Selected Parallel Execution Lanes */}
      {displayedTask ? (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-100">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono text-slate-700">./workspace/{displayedTask.outputDir}</span>
                <span aria-hidden="true">·</span>
                <span className="capitalize">{displayedTask.executionMode}</span>
                <span aria-hidden="true">·</span>
                <span>
                  {displayedTask.modelStrategy === 'default_compartido'
                    ? `LLM compartido: ${displayedTask.sharedModelUsed}`
                    : 'LLM mixto por puesto'}
                </span>
              </div>
              <h3 className="text-base font-semibold text-slate-900">
                {displayedTask.title}
              </h3>
              <p className="text-xs text-slate-600">{displayedTask.parallelBatchSummary}</p>
            </div>

            <div className="text-right text-xs shrink-0">
              <div
                className={`font-semibold ${
                  displayedTask.status === 'completado'
                    ? 'text-emerald-700'
                    : displayedTask.status === 'ejecutando'
                      ? 'text-blue-700'
                      : 'text-amber-700'
                }`}
              >
                {displayedTask.status === 'ejecutando'
                  ? liveTaskStatus || 'Ejecutando oleada paralela...'
                  : displayedTask.status === 'completado'
                    ? 'Tarea completada por el equipo'
                    : 'Completada con observaciones'}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums mt-0.5">
                {displayedTask.lanes.filter((l) => l.status === 'completada').length}/
                {displayedTask.lanes.length} puestos listos
              </div>
            </div>
          </div>

          {/* CapCut-Style Agent Timeline & Temporary Role Hiring */}
          <LabTimelineEditor
            lab={lab}
            task={displayedTask}
            disabled={isRunningTask}
            onHireTaskRole={onHireTaskRole}
            onRemoveHiredRole={onRemoveHiredRole}
            onUpdateTimeline={onUpdateTimeline}
          />

          {/* Parallel Role Lanes Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {displayedTask.lanes.map((lane) => {
              const st = getLaneStatusStyle(lane.status);
              const traces = liveTaskTracesByRole[lane.roleId] || [];
              const isHiredTemp = (displayedTask.hiredRoles || []).some(
                (r) => r.id === lane.roleId
              );
              return (
                <article
                  key={lane.roleId}
                  className={`p-4 bg-slate-50/70 border ${st.borderClass} rounded-lg space-y-2.5 flex flex-col justify-between`}
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className={`font-semibold inline-flex items-center gap-1 ${st.textClass}`}>
                        {lane.status === 'ejecutando' ? (
                          <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                        ) : lane.status === 'completada' ? (
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                        ) : lane.status === 'error' ? (
                          <XCircle className="w-3 h-3" aria-hidden="true" />
                        ) : null}
                        {st.label}
                      </span>
                      <span className="font-mono text-slate-500 tabular-nums">
                        {isHiredTemp ? 'Temporal' : 'Base'} · Olea {lane.waveIndex + 1} · {isLocalModelId(lane.assignedModel) ? 'Local' : 'API'}
                      </span>
                    </div>

                    <div>
                      <h4 className="text-xs font-semibold text-slate-900">
                        {lane.roleTitle}
                      </h4>
                      <div className="text-[11px] text-slate-600">
                        {lane.roleName} · <span className="font-mono">{lane.assignedModel}</span>
                      </div>
                    </div>

                    <p className="text-xs font-medium text-slate-800">{lane.subtaskTitle}</p>
                    {lane.liveNote && (
                      <p className="text-[11px] text-slate-600 leading-snug">{lane.liveNote}</p>
                    )}

                    {traces.length > 0 && (
                      <div className="pt-1 space-y-1 font-mono text-[10px] text-slate-600">
                        {traces.slice(-3).map((tr) => (
                          <div key={tr.id} className="truncate">
                            {tr.toolName}: {tr.summary || tr.status}
                          </div>
                        ))}
                      </div>
                    )}

                    {lane.outputSummary && (
                      <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded p-2 line-clamp-3">
                        {lane.outputSummary}
                      </p>
                    )}
                    {lane.error && (
                      <p className="text-[11px] text-red-700 bg-red-50 border border-red-200 rounded p-2">
                        {lane.error}
                      </p>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-200/70 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                    <span className="truncate">{lane.expectedArtifact.split('/').pop()}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="tabular-nums">
                        {lane.durationMs ? `${(lane.durationMs / 1000).toFixed(1)}s` : `${lane.traceCount} ops`}
                      </span>
                      {onRespawnTaskRole && !isRunningTask && (
                        <button
                          type="button"
                          disabled={respawningRoleId === lane.roleId}
                          onClick={() => handleRespawnLane(displayedTask.id, lane.roleId)}
                          title="Reconstruye contexto desde el Tablero Central y lanza reemplazo stateless"
                          className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-sans font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-2.5 h-2.5 ${respawningRoleId === lane.roleId ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          <span>Respawn</span>
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Generated Master Media Previews */}
          {displayedTask.masterArtifactPaths.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Clapperboard className="w-4 h-4 text-blue-600" aria-hidden="true" />
                <span>
                  Artefactos multimedia generados ({displayedTask.masterArtifactPaths.length})
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {displayedTask.masterArtifactPaths.map((ap) => {
                  const rawUrl = `/api/workspace/raw?path=${encodeURIComponent(ap)}`;
                  return (
                    <div
                      key={ap}
                      className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-[11px] font-mono text-slate-800 truncate">{ap}</div>
                        <a
                          href={rawUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline shrink-0"
                        >
                          <span>Abrir</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      <WorkspaceMediaPreview path={ap} />
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      ) : (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Planificador CapCut de la próxima tarea ({lab.orgChart.length} puestos base)
                </h3>
                <p className="text-xs text-slate-500">
                  Vista previa de intervención por segundo y cobertura QA continua (0s al final). Lanza la tarea arriba para editar clips o contratar roles temporales.
                </p>
              </div>
            </div>
          </div>

          <LabTimelineEditor
            lab={lab}
            task={{
              id: 'preview-plan',
              title: 'Vista previa del plan multi-agente',
              prompt: prompt || 'Próxima tarea',
              executionMode,
              modelStrategy: useDefaultModel ? 'default_compartido' : 'por_puesto',
              sharedModelUsed: defaultModel,
              createdAt: new Date().toISOString(),
              status: 'completado',
              outputDir: 'preview',
              parallelBatchSummary: plannedWaves.summary,
              lanes: lab.orgChart.map((r, idx) => ({
                roleId: r.id,
                roleName: r.name,
                roleTitle: r.title,
                assignedModel: useDefaultModel ? defaultModel : r.assignedModel,
                waveIndex: idx,
                subtaskTitle: r.specialty,
                objective: r.specialty,
                expectedArtifact: `${r.id}.md`,
                artifactPaths: [],
                status: 'pendiente',
                traceCount: 0,
              })),
              masterArtifactPaths: [],
              generatedSceneIds: [],
            }}
            disabled
          />
        </section>
      )}

      {/* Past Task Runs Selector */}
      {pastTasks.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-600" aria-hidden="true" />
            <h3 className="text-xs font-semibold text-slate-900">
              Historial de tareas enviadas a este laboratorio ({pastTasks.length})
            </h3>
          </div>
          <div className="divide-y divide-slate-100">
            {pastTasks.map((tk) => (
              <button
                key={tk.id}
                type="button"
                onClick={() => setSelectedPastTaskId(tk.id)}
                className={`w-full py-2.5 px-2 text-left flex flex-wrap items-center justify-between gap-2 rounded hover:bg-slate-50 cursor-pointer text-xs ${
                  displayedTask?.id === tk.id ? 'bg-blue-50/50' : ''
                }`}
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{tk.title}</div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {tk.outputDir} · {tk.executionMode} ·{' '}
                    {tk.masterArtifactPaths.length} multimedia
                  </div>
                </div>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums shrink-0">
                  {new Date(tk.createdAt).toLocaleString('es-ES')}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Immutable Central Board (SSOT), Artifact Handoffs & Escalations */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-600" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Tablero Central Inmutable (SSOT), Contratos de Artefacto y Delegaciones
              </h3>
              <p className="text-xs text-slate-500">
                Fuente única de verdad en ledger JSONL para agentes stateless, handoffs con hash SHA-256 y escalaciones al Cerebro.
              </p>
            </div>
          </div>
          {lab.centralBoardSummary && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-700 tabular-nums">
              <span>Eventos: {lab.centralBoardSummary.totalEvents}</span>
              <span>Contratos: {lab.centralBoardSummary.activeHandoffs}</span>
              <span className={lab.centralBoardSummary.securityBlocks > 0 ? 'text-red-700 font-semibold' : ''}>
                Bloqueos sandbox: {lab.centralBoardSummary.securityBlocks}
              </span>
              <span>Delegaciones: {lab.centralBoardSummary.delegations}</span>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="text-xs font-semibold text-slate-900">
              Últimos Contratos de Entrega ({lab.handoffContracts?.length || 0})
            </div>
            {lab.handoffContracts && lab.handoffContracts.length > 0 ? (
              <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                {lab.handoffContracts.slice(0, 6).map((hc) => (
                  <div key={hc.id} className="p-2.5 bg-white border border-slate-200 rounded text-[11px] space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="font-semibold text-slate-900 truncate">{hc.artifactPath}</span>
                      <span className="text-emerald-700 shrink-0">
                        {hc.sizeBytes} B · {hc.sha256.slice(0, 8)}
                      </span>
                    </div>
                    <div className="text-slate-600">De: {hc.fromRoleName}</div>
                    {hc.keyFacts.slice(0, 2).map((fact, idx) => (
                      <div key={idx} className="text-slate-500 truncate">
                        · {fact}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Los contratos verificados con SHA-256 aparecerán aquí al ejecutarse tareas o escenas.
              </p>
            )}
          </div>

          <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
            <div className="text-xs font-semibold text-slate-900">
              Bitácora Ledger Inmutable y Escalaciones ({lab.recentBoardEvents?.length || 0})
            </div>
            {lab.recentBoardEvents && lab.recentBoardEvents.length > 0 ? (
              <div className="space-y-1.5 max-h-52 overflow-y-auto pr-1 font-mono text-[11px]">
                {lab.recentBoardEvents.slice(0, 10).map((ev) => (
                  <div
                    key={ev.id}
                    className={`p-2 rounded border ${
                      ev.type === 'security_blocked'
                        ? 'bg-red-50 border-red-200 text-red-800'
                        : ev.type === 'role_respawned' || ev.type === 'delegation_escalated'
                          ? 'bg-amber-50 border-amber-200 text-amber-900'
                          : 'bg-white border-slate-200 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">#{ev.seq} [{ev.type}]</span>
                      <span className="text-[10px] text-slate-500">
                        {new Date(ev.createdAt).toLocaleTimeString('es-ES')}
                      </span>
                    </div>
                    <div className="font-sans text-xs mt-0.5">{ev.summary}</div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Sin eventos en el tablero central todavía.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Expert Cognitive, Psychological, Sensory & KV-Cache Diagnostics */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-700" aria-hidden="true" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Batería de Pruebas Expertas (Psicología Cognitiva, Seguridad Sensorial y KV-Cache)
              </h3>
              <p className="text-xs text-slate-500">
                Audita experimentalmente poda de herramientas (Ley de Hick), anti-teléfono-descompuesto, fronteras metacognitivas, escudo anti-inyección DOM, recuperación stateless y caché KV.
              </p>
            </div>
          </div>

          {onRunCognitiveDiagnostics && (
            <button
              type="button"
              disabled={runningDiagnostics}
              onClick={handleRunDiagnostics}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
            >
              {runningDiagnostics ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {runningDiagnostics ? 'Evaluando...' : 'Ejecutar batería experta'}
              </span>
            </button>
          )}
        </div>

        {diagnosticReport && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
              <span className="font-semibold text-slate-900">
                Resultado global: {diagnosticReport.totalPassed}/{diagnosticReport.totalChecks} pruebas superadas ({diagnosticReport.overallScore}%)
              </span>
              <span className="font-mono text-slate-500">
                {new Date(diagnosticReport.runAt).toLocaleString('es-ES')}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {diagnosticReport.checks.map((chk) => (
                <article
                  key={chk.id}
                  className={`p-3.5 rounded-lg border space-y-1.5 ${
                    chk.passed
                      ? 'bg-emerald-50/40 border-emerald-200'
                      : 'bg-red-50/50 border-red-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-mono uppercase text-slate-600">
                      {chk.discipline.replace(/_/g, ' ')}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-semibold ${
                        chk.passed ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {chk.passed ? (
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                      {chk.passed ? 'SUPERADA' : 'FALLO'}
                    </span>
                  </div>
                  <h4 className="text-xs font-semibold text-slate-900">{chk.title}</h4>
                  <p className="text-[11px] text-slate-600 leading-relaxed">{chk.hypothesis}</p>
                  <div className="flex items-center justify-between gap-2 pt-1 text-[11px] font-mono text-slate-800">
                    <span>{chk.metricLabel}</span>
                    <span className="text-slate-500">{chk.durationMs} ms</span>
                  </div>
                  <p className="text-[11px] text-slate-700">{chk.detail}</p>
                </article>
              ))}
            </div>
          </div>
        )}
      </section>

      {onRunStressBenchmarks && (
        <LabBenchmarksSection onRunStressBenchmarks={onRunStressBenchmarks} />
      )}
    </div>
  );
}

import { Clock, Film, Play, Plus, Save, ShieldCheck, Trash2, UserPlus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  API_MODEL_PRESETS,
  LOCAL_MODEL_PRESETS,
  WEB_MODEL_PRESETS,
} from '../lib/labEngine';
import {
  buildCapCutTimelineForTask,
  normalizeTimelineClip,
} from '../lib/labTimeline';
import type {
  LabEnterprise,
  LabTaskRun,
  LabTimelineClip,
  ModelId,
} from '../types';

interface LabTimelineEditorProps {
  lab: LabEnterprise;
  task: LabTaskRun;
  disabled?: boolean;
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

const HIRE_PRESETS = [
  {
    label: '+ Investigador de Fuentes & Contactos',
    title: 'Investigador de Fuentes, Autores y Competencia',
    specialty: 'Extracción verificada de correos, teléfonos, canales y fuentes competidoras sin alucinar',
    name: 'Equipo OSINT',
  },
  {
    label: '+ Refuerzo Render 3D',
    title: 'Especialista Extra de Render 3D',
    specialty: 'Aceleración paralela de escenas Blender/Manim y composición visual',
    name: 'Refuerzo Visual',
  },
  {
    label: '+ Editor Voz TTS y Mezcla',
    title: 'Especialista Audio TTS y Sincronización',
    specialty: 'Generación de locución, mezcla espectral y ajuste cuadro por cuadro',
    name: 'Audio Refuerzo',
  },
];

export function LabTimelineEditor({
  lab,
  task,
  disabled,
  onHireTaskRole,
  onRemoveHiredRole,
  onUpdateTimeline,
}: LabTimelineEditorProps) {
  const computedInitial = useMemo(() => {
    const built = buildCapCutTimelineForTask({
      orgChart: lab.orgChart,
      hiredRoles: task.hiredRoles,
      lanes: task.lanes,
      totalDurationSec: task.totalDurationSec,
    });
    if (task.timelineClips && task.timelineClips.length > 0) {
      const total = task.totalDurationSec || built.totalDurationSec;
      return {
        totalDurationSec: total,
        clips: task.timelineClips.map((c) => normalizeTimelineClip(c, total)),
      };
    }
    return built;
  }, [lab.orgChart, task]);

  const [totalDurationSec, setTotalDurationSec] = useState<number>(
    computedInitial.totalDurationSec
  );
  const [clips, setClips] = useState<LabTimelineClip[]>(computedInitial.clips);
  const [playheadSec, setPlayheadSec] = useState<number>(0);
  const [savingTimeline, setSavingTimeline] = useState(false);
  const [timelineMsg, setTimelineMsg] = useState<string | null>(null);

  const [showHireForm, setShowHireForm] = useState(false);
  const [hireTitle, setHireTitle] = useState('');
  const [hireName, setHireName] = useState('');
  const [hireSpecialty, setHireSpecialty] = useState('');
  const [hireModel, setHireModel] = useState<ModelId>(
    lab.defaultModel || 'gemini-4-hydrogen'
  );
  const [hireStartSec, setHireStartSec] = useState<number>(0);
  const [hireDurationSec, setHireDurationSec] = useState<number>(15);
  const [hiringBusy, setHiringBusy] = useState(false);
  const [removingRoleId, setRemovingRoleId] = useState<string | null>(null);

  useEffect(() => {
    setTotalDurationSec(computedInitial.totalDurationSec);
    setClips(computedInitial.clips);
    setPlayheadSec((prev) => Math.min(prev, computedInitial.totalDurationSec));
    setTimelineMsg(null);
  }, [task.id, computedInitial]);

  const rulerTicks = useMemo(() => {
    const safeTotal = Math.max(15, totalDurationSec);
    const step = safeTotal <= 30 ? 5 : safeTotal <= 90 ? 10 : safeTotal <= 180 ? 20 : 30;
    const ticks: number[] = [];
    for (let t = 0; t <= safeTotal; t += step) {
      ticks.push(t);
    }
    if (ticks[ticks.length - 1] !== safeTotal) {
      ticks.push(safeTotal);
    }
    return ticks;
  }, [totalDurationSec]);

  const activeAtPlayhead = useMemo(
    () =>
      clips.filter(
        (c) =>
          c.qaContinuous ||
          (playheadSec >= c.startSec && playheadSec <= c.startSec + c.durationSec)
      ),
    [clips, playheadSec]
  );

  const handleTotalDurationChange = (nextTotalRaw: number) => {
    const safeTotal = Math.max(15, Math.min(3600, Math.round(nextTotalRaw || 40)));
    setTotalDurationSec(safeTotal);
    setClips((prev) => prev.map((c) => normalizeTimelineClip(c, safeTotal)));
    setPlayheadSec((p) => Math.min(p, safeTotal));
  };

  const handleClipChange = (
    roleId: string,
    patch: { startSec?: number; durationSec?: number }
  ) => {
    setClips((prev) =>
      prev.map((c) => {
        if (c.roleId !== roleId || c.qaContinuous) return c;
        return normalizeTimelineClip(
          {
            ...c,
            startSec: patch.startSec !== undefined ? patch.startSec : c.startSec,
            durationSec:
              patch.durationSec !== undefined ? patch.durationSec : c.durationSec,
          },
          totalDurationSec
        );
      })
    );
  };

  const handleSaveTimeline = async () => {
    if (!onUpdateTimeline || savingTimeline) return;
    setSavingTimeline(true);
    setTimelineMsg(null);
    try {
      await onUpdateTimeline(task.id, {
        totalDurationSec,
        clips,
      });
      setTimelineMsg('Línea de tiempo guardada en la tarea.');
    } catch (err) {
      setTimelineMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingTimeline(false);
    }
  };

  const handleHireSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onHireTaskRole || !hireTitle.trim() || hiringBusy) return;
    setHiringBusy(true);
    setTimelineMsg(null);
    try {
      await onHireTaskRole(task.id, {
        name: hireName.trim() || undefined,
        title: hireTitle.trim(),
        specialty: hireSpecialty.trim() || undefined,
        assignedModel: hireModel,
        startSec: hireStartSec,
        durationSec: hireDurationSec,
      });
      setHireTitle('');
      setHireName('');
      setHireSpecialty('');
      setShowHireForm(false);
      setTimelineMsg('Rol temporal contratado y agregado a la línea de tiempo.');
    } catch (err) {
      setTimelineMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setHiringBusy(false);
    }
  };

  const handleRemoveTemporal = async (roleId: string) => {
    if (!onRemoveHiredRole || removingRoleId) return;
    setRemovingRoleId(roleId);
    setTimelineMsg(null);
    try {
      await onRemoveHiredRole(task.id, roleId);
      setTimelineMsg('Rol temporal retirado de esta tarea.');
    } catch (err) {
      setTimelineMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRemovingRoleId(null);
    }
  };

  const tempCount = clips.filter((c) => c.employmentKind === 'temporal').length;
  const baseCount = clips.length - tempCount;

  return (
    <div className="border border-slate-200 rounded-xl bg-slate-50/70 p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Film className="w-4 h-4 text-blue-600" aria-hidden="true" />
            <h4 className="text-xs font-semibold text-slate-900">
              Línea de tiempo multipista estilo CapCut ({clips.length} pistas · {baseCount} base / {tempCount} temporales)
            </h4>
          </div>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Define cuándo interviene cada agente en segundos. El rol QA participa de forma continua de 0s a {totalDurationSec}s.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700">
            <Clock className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span>Total (s):</span>
            <input
              type="number"
              min={15}
              max={3600}
              value={totalDurationSec}
              disabled={disabled}
              onChange={(e) => handleTotalDurationChange(Number(e.target.value))}
              className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded tabular-nums"
            />
          </label>

          {onHireTaskRole && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setShowHireForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{showHireForm ? 'Cerrar contratación' : 'Contratar rol temporal'}</span>
            </button>
          )}

          {onUpdateTimeline && (
            <button
              type="button"
              disabled={disabled || savingTimeline}
              onClick={handleSaveTimeline}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{savingTimeline ? 'Guardando...' : 'Guardar línea de tiempo'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Hire Temporary Role Form */}
      {showHireForm && onHireTaskRole && (
        <form
          onSubmit={handleHireSubmit}
          className="bg-white border border-blue-200 rounded-lg p-3.5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900">
              Contratar refuerzo temporal para esta tarea (por carga o tiempo límite)
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {HIRE_PRESETS.map((preset) => (
                <button
                  key={preset.title}
                  type="button"
                  onClick={() => {
                    setHireTitle(preset.title);
                    setHireName(preset.name);
                    setHireSpecialty(preset.specialty);
                  }}
                  className="px-2 py-0.5 text-[10px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="lg:col-span-2">
              <label htmlFor="hire-role-title" className="block text-[11px] font-medium text-slate-600 mb-1">
                Cargo / Rol temporal
              </label>
              <input
                id="hire-role-title"
                type="text"
                value={hireTitle}
                onChange={(e) => setHireTitle(e.target.value)}
                placeholder="Ej. Investigador de Fuentes & Contactos"
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label htmlFor="hire-role-name" className="block text-[11px] font-medium text-slate-600 mb-1">
                Alias / Nombre
              </label>
              <input
                id="hire-role-name"
                type="text"
                value={hireName}
                onChange={(e) => setHireName(e.target.value)}
                placeholder="Opcional"
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
              />
            </div>

            <div>
              <label htmlFor="hire-role-model" className="block text-[11px] font-medium text-slate-600 mb-1">
                Modelo LLM
              </label>
              <select
                id="hire-role-model"
                value={hireModel}
                onChange={(e) => setHireModel(e.target.value as ModelId)}
                className="w-full px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
              >
                <optgroup label="API">
                  {API_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Local">
                  {LOCAL_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Vía Web">
                  {WEB_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

            <div>
              <label htmlFor="hire-role-start" className="block text-[11px] font-medium text-slate-600 mb-1">
                Inicio (s)
              </label>
              <input
                id="hire-role-start"
                type="number"
                min={0}
                max={totalDurationSec}
                value={hireStartSec}
                onChange={(e) => setHireStartSec(Number(e.target.value))}
                className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="hire-role-dur" className="block text-[11px] font-medium text-slate-600 mb-1">
                Duración (s)
              </label>
              <input
                id="hire-role-dur"
                type="number"
                min={2}
                max={totalDurationSec}
                value={hireDurationSec}
                onChange={(e) => setHireDurationSec(Number(e.target.value))}
                className="w-full px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Especialidad del rol temporal"
              value={hireSpecialty}
              onChange={(e) => setHireSpecialty(e.target.value)}
              placeholder="Especialidad puntual para esta tarea (ej. scraping verificado y contacto de autores)..."
              className="flex-1 min-w-[220px] px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md"
            />
            <button
              type="submit"
              disabled={!hireTitle.trim() || hiringBusy}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{hiringBusy ? 'Contratando...' : 'Confirmar contratación temporal'}</span>
            </button>
          </div>
        </form>
      )}

      {/* Playhead Scrub & Ruler */}
      <div className="bg-slate-900 text-slate-100 rounded-lg p-3 space-y-2.5 overflow-x-auto">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 font-mono tabular-nums">
            <Play className="w-3 h-3 text-emerald-400" aria-hidden="true" />
            <span>
              Cabezal t = <strong className="text-emerald-300">{playheadSec}s</strong> / {totalDurationSec}s
            </span>
          </div>
          <div className="text-slate-300 truncate max-w-xl">
            Activos en {playheadSec}s:{' '}
            {activeAtPlayhead.length > 0
              ? activeAtPlayhead.map((c) => c.roleName).join(', ')
              : 'Ninguno'}
          </div>
        </div>

        <input
          type="range"
          aria-label="Posición del cabezal en la línea de tiempo (segundos)"
          min={0}
          max={totalDurationSec}
          step={1}
          value={playheadSec}
          onChange={(e) => setPlayheadSec(Number(e.target.value))}
          className="w-full accent-emerald-400 cursor-pointer"
        />

        <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums border-b border-slate-700 pb-1">
          {rulerTicks.map((tick) => (
            <span key={tick}>{tick}s</span>
          ))}
        </div>

        {/* Multi-track CapCut Lanes */}
        <div className="space-y-2 pt-1 min-w-[600px]">
          {clips.map((clip) => {
            const leftPct = Math.max(0, Math.min(100, (clip.startSec / totalDurationSec) * 100));
            const widthPct = Math.max(
              4,
              Math.min(100 - leftPct, (clip.durationSec / totalDurationSec) * 100)
            );
            const playheadPct = (playheadSec / totalDurationSec) * 100;
            const isTemporal = clip.employmentKind === 'temporal';

            return (
              <div
                key={clip.roleId}
                className="grid grid-cols-12 gap-2 items-center text-[11px]"
              >
                <div className="col-span-4 flex items-center justify-between gap-1.5 pr-1 min-w-0">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {clip.qaContinuous && (
                        <ShieldCheck
                          className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span className="font-medium text-slate-100 truncate">
                        {clip.roleName}
                      </span>
                      <span
                        className={`text-[9.5px] font-mono px-1 py-0.2 rounded border shrink-0 ${
                          isTemporal
                            ? 'border-amber-500/50 text-amber-300 bg-amber-950/60'
                            : 'border-slate-600 text-slate-300 bg-slate-800'
                        }`}
                      >
                        {isTemporal ? 'Temporal' : 'Base'}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">
                      {clip.roleTitle}
                    </div>
                  </div>

                  {isTemporal && onRemoveHiredRole && (
                    <button
                      type="button"
                      disabled={disabled || removingRoleId === clip.roleId}
                      onClick={() => handleRemoveTemporal(clip.roleId)}
                      title="Retirar rol temporal de esta tarea"
                      className="p-1 text-slate-400 hover:text-red-400 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3 h-3" aria-hidden="true" />
                    </button>
                  )}
                </div>

                {/* Visual Clip Bar Track */}
                <div className="col-span-5 relative h-7 bg-slate-800 rounded border border-slate-700 overflow-hidden">
                  <div
                    style={{ left: `${playheadPct}%` }}
                    className="absolute top-0 bottom-0 w-0.5 bg-emerald-400/70 z-10 pointer-events-none"
                  />
                  <div
                    style={{
                      left: `${clip.qaContinuous ? 0 : leftPct}%`,
                      width: `${clip.qaContinuous ? 100 : widthPct}%`,
                    }}
                    className={`absolute top-1 bottom-1 rounded px-2 flex items-center justify-between text-[10px] font-mono tabular-nums truncate ${
                      clip.qaContinuous
                        ? 'bg-emerald-700/85 border border-emerald-400 text-white'
                        : isTemporal
                          ? 'bg-amber-600/85 border border-amber-300 text-white'
                          : 'bg-blue-600/85 border border-blue-400 text-white'
                    }`}
                  >
                    <span className="truncate">
                      {clip.qaContinuous
                        ? `0s → ${totalDurationSec}s · QA Continuo`
                        : `${clip.startSec}s → ${clip.startSec + clip.durationSec}s`}
                    </span>
                  </div>
                </div>

                {/* Exact seconds controls */}
                <div className="col-span-3 flex items-center justify-end gap-1.5 font-mono tabular-nums">
                  {clip.qaContinuous ? (
                    <span className="text-[10px] text-emerald-300">
                      Toda la línea (0-{totalDurationSec}s)
                    </span>
                  ) : (
                    <>
                      <input
                        type="number"
                        aria-label={`Inicio en segundos para ${clip.roleName}`}
                        min={0}
                        max={Math.max(0, totalDurationSec - 2)}
                        value={clip.startSec}
                        disabled={disabled}
                        onChange={(e) =>
                          handleClipChange(clip.roleId, {
                            startSec: Number(e.target.value),
                          })
                        }
                        className="w-12 px-1.5 py-0.5 text-[10px] bg-slate-800 border border-slate-600 rounded text-slate-100"
                        title="Inicio (segundos)"
                      />
                      <span className="text-slate-500">s +</span>
                      <input
                        type="number"
                        aria-label={`Duración en segundos para ${clip.roleName}`}
                        min={2}
                        max={totalDurationSec}
                        value={clip.durationSec}
                        disabled={disabled}
                        onChange={(e) =>
                          handleClipChange(clip.roleId, {
                            durationSec: Number(e.target.value),
                          })
                        }
                        className="w-12 px-1.5 py-0.5 text-[10px] bg-slate-800 border border-slate-600 rounded text-slate-100"
                        title="Duración (segundos)"
                      />
                      <span className="text-slate-500">s</span>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {timelineMsg && (
        <div className="text-xs text-slate-700 bg-white border border-slate-200 rounded-md px-3 py-2">
          {timelineMsg}
        </div>
      )}
    </div>
  );
}

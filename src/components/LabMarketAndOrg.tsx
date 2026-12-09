import {
  BookOpen,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  FileCode2,
  Loader2,
  Maximize2,
  Network,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveRoleSandboxPolicy } from '../lib/cognitiveHarness';
import {
  API_MODEL_PRESETS,
  LOCAL_MODEL_PRESETS,
  WEB_MODEL_PRESETS,
  isLocalModelId,
  isWebModelId,
  planParallelExecutionWaves,
  resolveDefaultWebConfigForModel,
} from '../lib/labEngine';
import type {
  LabEnterprise,
  ModelId,
  OrgAgentRole,
  WebBrowserEngine,
  WebLlmConfig,
} from '../types';

interface LabMarketAndOrgProps {
  mode: 'identity' | 'org';
  lab: LabEnterprise;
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
  onManageTool?: (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ) => Promise<{ exitCode: number | null; output: string }>;
  onRefreshResources?: () => Promise<void>;
  onCleanRenderCache?: () => Promise<string>;
  onUpdateRolePlaybook?: (roleId: string, playbookMarkdown: string) => Promise<void>;
}

const KNOWN_MODEL_VALUES = new Set([
  ...API_MODEL_PRESETS.map((m) => m.value),
  ...LOCAL_MODEL_PRESETS.map((m) => m.value),
  ...WEB_MODEL_PRESETS.map((m) => m.value),
]);

export function LabMarketAndOrg({
  mode,
  lab,
  onUpdateRoleModel,
  onApplyDefaultModel,
  onManageTool,
  onRefreshResources,
  onCleanRenderCache,
  onUpdateRolePlaybook,
}: LabMarketAndOrgProps) {
  const [selectedRoleId, setSelectedRoleId] = useState<string>(
    lab.orgChart[0]?.id || ''
  );
  const [savingRole, setSavingRole] = useState(false);

  // Semantic Zoom & Pan state for Org Chart
  const [zoom, setZoom] = useState<number>(1.0);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ dragging: boolean; startX: number; startY: number; origX: number; origY: number }>({
    dragging: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
  });

  // External tool install/uninstall state
  const [toolBusyId, setToolBusyId] = useState<string | null>(null);
  const [toolOutputs, setToolOutputs] = useState<Record<string, string>>({});

  // Org-wide default LLM state
  const [defaultModelDraft, setDefaultModelDraft] = useState<string>(
    lab.defaultModel || lab.orgChart[0]?.assignedModel || 'gemini-4-hydrogen'
  );
  const [customDefaultMode, setCustomDefaultMode] = useState<boolean>(false);
  const [customDefaultInput, setCustomDefaultInput] = useState<string>('');
  const [defaultWebUrl, setDefaultWebUrl] = useState<string>(
    lab.defaultWebLlmConfig?.url || 'https://www.google.com'
  );
  const [defaultWebDesc, setDefaultWebDesc] = useState<string>(
    lab.defaultWebLlmConfig?.description || 'ir a la seccion IA'
  );
  const [defaultWebGov, setDefaultWebGov] = useState<boolean>(
    lab.defaultWebLlmConfig?.computerGovernance !== false
  );
  const [defaultWebEngine, setDefaultWebEngine] = useState<WebBrowserEngine>(
    lab.defaultWebLlmConfig?.browserEngine || 'auto'
  );
  const [applyingDefault, setApplyingDefault] = useState(false);

  // Per-role custom API model, Web LLM config & playbook editor state
  const [customRoleInput, setCustomRoleInput] = useState<string>('');
  const [customRoleEditing, setCustomRoleEditing] = useState<boolean>(false);
  const [roleWebUrl, setRoleWebUrl] = useState<string>('https://www.google.com');
  const [roleWebDesc, setRoleWebDesc] = useState<string>('ir a la seccion IA');
  const [roleWebGov, setRoleWebGov] = useState<boolean>(true);
  const [roleWebEngine, setRoleWebEngine] = useState<WebBrowserEngine>('auto');
  const [playbookDraft, setPlaybookDraft] = useState<string>('');
  const [savingPlaybook, setSavingPlaybook] = useState<boolean>(false);
  const [playbookSavedNote, setPlaybookSavedNote] = useState<string | null>(null);

  const selectedRole: OrgAgentRole | undefined = useMemo(
    () => lab.orgChart.find((r) => r.id === selectedRoleId) || lab.orgChart[0],
    [lab.orgChart, selectedRoleId]
  );

  const selectedRolePolicy = useMemo(
    () => (selectedRole ? resolveRoleSandboxPolicy(selectedRole) : null),
    [selectedRole]
  );

  useEffect(() => {
    const cur = lab.defaultModel || lab.orgChart[0]?.assignedModel || 'gemini-4-hydrogen';
    setDefaultModelDraft(cur);
    if (!KNOWN_MODEL_VALUES.has(cur) && !isLocalModelId(cur) && !isWebModelId(cur)) {
      setCustomDefaultMode(true);
      setCustomDefaultInput(cur);
    } else {
      setCustomDefaultMode(false);
    }
    const resolvedDefWeb = resolveDefaultWebConfigForModel(cur, lab.defaultWebLlmConfig);
    setDefaultWebUrl(resolvedDefWeb.url);
    setDefaultWebDesc(resolvedDefWeb.description);
    setDefaultWebGov(resolvedDefWeb.computerGovernance !== false);
    setDefaultWebEngine(resolvedDefWeb.browserEngine || 'auto');
  }, [lab.defaultModel, lab.defaultWebLlmConfig, lab.id]);

  useEffect(() => {
    if (!selectedRole) return;
    const isCustom =
      !KNOWN_MODEL_VALUES.has(selectedRole.assignedModel) &&
      !isLocalModelId(selectedRole.assignedModel) &&
      !isWebModelId(selectedRole.assignedModel);
    setCustomRoleEditing(isCustom);
    setCustomRoleInput(isCustom ? selectedRole.assignedModel : '');
    const resolvedRoleWeb = resolveDefaultWebConfigForModel(
      selectedRole.assignedModel,
      selectedRole.webLlmConfig || lab.defaultWebLlmConfig
    );
    setRoleWebUrl(resolvedRoleWeb.url);
    setRoleWebDesc(resolvedRoleWeb.description);
    setRoleWebGov(resolvedRoleWeb.computerGovernance !== false);
    setRoleWebEngine(resolvedRoleWeb.browserEngine || 'auto');
    setPlaybookDraft(selectedRole.playbookMarkdown || '');
    setPlaybookSavedNote(null);
  }, [
    selectedRole?.id,
    selectedRole?.assignedModel,
    selectedRole?.webLlmConfig,
    selectedRole?.playbookMarkdown,
    lab.defaultWebLlmConfig,
  ]);

  const parallelPlan = useMemo(
    () => planParallelExecutionWaves(lab.orgChart),
    [lab.orgChart]
  );

  const zoomTier: 'macro' | 'medio' | 'micro' =
    zoom < 0.95 ? 'macro' : zoom < 1.45 ? 'medio' : 'micro';

  // Deterministic tiered layout for Semantic Zoom Org Chart
  const orgLayout = useMemo(() => {
    const tiers = new Map<number, OrgAgentRole[]>();
    for (const r of lab.orgChart) {
      const t = r.tier || 2;
      if (!tiers.has(t)) tiers.set(t, []);
      tiers.get(t)!.push(r);
    }
    const sortedTiers = Array.from(tiers.keys()).sort((a, b) => a - b);
    const positions = new Map<string, { x: number; y: number }>();
    const cardW = zoomTier === 'micro' ? 290 : zoomTier === 'medio' ? 245 : 205;
    const cardH = zoomTier === 'micro' ? 225 : zoomTier === 'medio' ? 148 : 82;
    const rowGap = zoomTier === 'micro' ? 275 : zoomTier === 'medio' ? 195 : 120;
    const maxCols = Math.max(
      1,
      ...sortedTiers.map((t) => (tiers.get(t) || []).length)
    );
    const width = Math.max(980, maxCols * (cardW + 34) + 80);

    sortedTiers.forEach((tierNum, rowIdx) => {
      const rowRoles = tiers.get(tierNum) || [];
      const y = 32 + rowIdx * rowGap;
      const step = width / (rowRoles.length + 1);
      rowRoles.forEach((r, colIdx) => {
        positions.set(r.id, {
          x: Math.round(step * (colIdx + 1) - cardW / 2),
          y,
        });
      });
    });

    const height = Math.max(320, sortedTiers.length * rowGap + 48);
    return { positions, width, height, cardW, cardH };
  }, [lab.orgChart, zoomTier]);

  const handleRunToolAction = async (
    toolId: string,
    action: 'check' | 'install' | 'uninstall'
  ) => {
    if (!onManageTool || toolBusyId) return;
    setToolBusyId(toolId);
    try {
      const res = await onManageTool(toolId, action);
      setToolOutputs((prev) => ({
        ...prev,
        [toolId]: `[exit ${res.exitCode}] ${res.output}`,
      }));
    } catch (err) {
      setToolOutputs((prev) => ({
        ...prev,
        [toolId]: `Error: ${err instanceof Error ? err.message : String(err)}`,
      }));
    } finally {
      setToolBusyId(null);
    }
  };

  const handleModelChange = async (
    roleId: string,
    model: ModelId,
    webLlmConfig?: WebLlmConfig
  ) => {
    setSavingRole(true);
    try {
      await onUpdateRoleModel(roleId, model, webLlmConfig);
    } finally {
      setSavingRole(false);
    }
  };

  const handleApplyDefaultSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetModel = customDefaultMode
      ? customDefaultInput.trim()
      : defaultModelDraft.trim();
    if (!targetModel) return;
    setApplyingDefault(true);
    try {
      const webCfg = isWebModelId(targetModel)
        ? {
            url: defaultWebUrl.trim() || 'https://www.google.com',
            description: defaultWebDesc.trim() || 'ir a la seccion IA',
            presetId: targetModel,
            computerGovernance: defaultWebGov,
            browserEngine: defaultWebEngine,
          }
        : undefined;
      await onApplyDefaultModel(targetModel as ModelId, 'paralelo', webCfg);
    } finally {
      setApplyingDefault(false);
    }
  };

  const handleSavePlaybook = async () => {
    if (!selectedRole || !onUpdateRolePlaybook || !playbookDraft.trim() || savingPlaybook) return;
    setSavingPlaybook(true);
    setPlaybookSavedNote(null);
    try {
      await onUpdateRolePlaybook(selectedRole.id, playbookDraft);
      setPlaybookSavedNote('Playbook guardado en disco (.agent-data/roles).');
    } catch (err) {
      setPlaybookSavedNote(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPlaybook(false);
    }
  };

  if (mode === 'identity') {
    return (
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
        {/* Top Row: Brand Identity + Complexity & Methodology */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
          <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-500">
                Identidad fija del laboratorio (constante para cualquier tarea) · {lab.brand.targetAudience.length} segmentos objetivo
              </div>
              <h2 className="text-xl font-semibold text-slate-900">
                {lab.brand.name}
              </h2>
              <p className="text-sm text-slate-700 leading-relaxed">
                {lab.brand.tagline}. {lab.brand.positioning}
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-4 border-t border-slate-100">
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900">Misión</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{lab.brand.mission}</p>
              </div>
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900">Visión</h3>
                <p className="text-xs text-slate-600 leading-relaxed">{lab.brand.vision}</p>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-2">
              <h3 className="text-xs font-semibold text-slate-900">Valores operativos</h3>
              <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-700">
                {lab.brand.values.map((val, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <span className="font-mono text-slate-400 tabular-nums">
                      0{i + 1}.
                    </span>
                    <span>{val}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">Público objetivo</h3>
              <div className="divide-y divide-slate-100">
                {lab.brand.targetAudience.map((aud, i) => (
                  <div key={i} className="py-2.5 first:pt-0 last:pb-0 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900">
                        {aud.segment}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        {aud.channel}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600">{aud.profile}</p>
                    <p className="text-xs text-slate-700">
                      <strong className="font-medium text-slate-800">Dolor real:</strong>{' '}
                      {aud.painPoint}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs font-medium text-slate-500">
                  Evaluador: {lab.complexity.evaluatedBy}
                </div>
                <h2 className="text-base font-semibold text-slate-900 mt-0.5">
                  Complejidad y metodología elegida
                </h2>
              </div>
              <div className="text-right shrink-0">
                <div className="text-lg font-mono font-bold text-slate-900 tabular-nums">
                  {lab.complexity.score}/100
                </div>
                <div className="text-xs font-medium text-blue-700 capitalize">
                  nivel {lab.complexity.tier}
                </div>
              </div>
            </div>

            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">
                Metodología: {lab.complexity.methodology.name}
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                {lab.complexity.methodology.rationale}
              </p>
              <div className="text-[11px] text-slate-500 pt-1">
                Cadencia: {lab.complexity.methodology.cadence}
              </div>
            </div>

            <div className="space-y-2.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Desglose por dimensión técnica
              </h3>
              {lab.complexity.dimensions.map((dim) => (
                <div key={dim.label} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">{dim.label}</span>
                    <span className="font-mono tabular-nums text-slate-600">
                      {dim.score}/100
                    </span>
                  </div>
                  <div className="h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full"
                      style={{ width: `${Math.min(100, Math.max(4, dim.score))}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500">{dim.detail}</p>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Charts Row */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {lab.charts.map((chart) => {
            const maxVal = Math.max(100, ...chart.bars.map((b) => b.value));
            const rowH = 38;
            const svgH = chart.bars.length * rowH + 24;
            return (
              <section
                key={chart.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{chart.title}</h3>
                  <p className="text-xs text-slate-500">{chart.subtitle}</p>
                </div>
                <div className="w-full overflow-x-auto">
                  <svg
                    viewBox={`0 0 580 ${svgH}`}
                    className="w-full min-w-[440px]"
                    role="img"
                    aria-label={chart.title}
                  >
                    {chart.bars.map((bar, idx) => {
                      const y = 14 + idx * rowH;
                      const barW = Math.round((bar.value / maxVal) * 240);
                      const unitSuffix = chart.unit.startsWith('%')
                        ? chart.unit
                        : ` ${chart.unit}`;
                      return (
                        <g key={bar.label} transform={`translate(0, ${y})`}>
                          <text
                            x="0"
                            y="13"
                            fontSize="11"
                            fill="#334155"
                            fontWeight="500"
                          >
                            {bar.label.length > 32
                              ? `${bar.label.slice(0, 30)}…`
                              : bar.label}
                          </text>
                          <rect
                            x="220"
                            y="2"
                            width="240"
                            height="14"
                            rx="4"
                            fill="#f1f5f9"
                          />
                          <rect
                            x="220"
                            y="2"
                            width={Math.max(4, barW)}
                            height="14"
                            rx="4"
                            fill={idx === chart.bars.length - 1 && chart.id.includes('bottleneck') ? '#16a34a' : '#2563eb'}
                          />
                          <text
                            x="470"
                            y="13"
                            fontSize="11"
                            fontFamily="monospace"
                            fontWeight="600"
                            fill="#0f172a"
                          >
                            {bar.value}
                            {unitSuffix}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              </section>
            );
          })}
        </div>

        {/* Market Studies & Real Audience Comments */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Estudios de mercado y fuentes reales ({lab.marketStudies.length})
            </h3>
            <div className="divide-y divide-slate-100">
              {lab.marketStudies.map((st) => (
                <article key={st.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex items-start justify-between gap-3">
                    <h4 className="text-xs font-semibold text-slate-900">{st.title}</h4>
                    <span className="text-[11px] font-mono font-semibold text-blue-700 whitespace-nowrap shrink-0">
                      {st.metricValue}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">{st.summary}</p>
                  <div className="flex items-center gap-2 text-[11px] text-slate-500">
                    <span>{st.sourceTitle}</span>
                    {st.sourceUrl && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={st.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                        >
                          <span>Abrir fuente</span>
                          <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Comentarios y pensamientos reales de usuarios ({lab.audienceComments.length})
            </h3>
            <div className="divide-y divide-slate-100">
              {lab.audienceComments.map((cmt) => (
                <article key={cmt.id} className="py-3 first:pt-0 last:pb-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                    <span className="font-semibold text-slate-800">
                      {cmt.authorOrContext}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{cmt.platform}</span>
                    <span aria-hidden="true">·</span>
                    <span
                      className={`font-medium ${
                        cmt.sentiment === 'frustracion'
                          ? 'text-red-700'
                          : cmt.sentiment === 'positivo'
                            ? 'text-emerald-700'
                            : 'text-amber-700'
                      }`}
                    >
                      sentimiento: {cmt.sentiment}
                    </span>
                  </div>
                  <div className="text-xs font-medium text-slate-900">
                    Problema: {cmt.painPoint}
                  </div>
                  <p className="text-xs text-slate-600 italic leading-relaxed">
                    {cmt.quoteSummary}
                  </p>
                </article>
              ))}
            </div>
          </section>
        </div>
      </div>
    );
  }

  // Mode === 'org': Organigrama, Canales e Ingeniería Anti-Cuellos de Botella
  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
      <div className="lg:flex-1 lg:overflow-y-auto p-4 sm:p-6 space-y-6 border-b lg:border-b-0 lg:border-r border-slate-200">
        {/* Org-Wide Default LLM & Parallel Workers Control */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Modelo LLM por defecto y ejecución en paralelo
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Unifica los {lab.orgChart.length} puestos con el mismo modelo (API o Local) o ajusta cada puesto por separado en el panel derecho.
              </p>
            </div>
            <span className="text-[11px] font-mono text-slate-600 tabular-nums">
              {parallelPlan.waves.length} oleada(s) ·{' '}
              {parallelPlan.sameModelAllRoles
                ? `compartido: ${parallelPlan.sharedModelId}`
                : 'mixto por puesto'}
            </span>
          </div>

          <form onSubmit={handleApplyDefaultSubmit} className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Modelo LLM por defecto para todo el organigrama"
                value={customDefaultMode ? '__custom_api__' : defaultModelDraft}
                onChange={(e) => {
                  if (e.target.value === '__custom_api__') {
                    setCustomDefaultMode(true);
                  } else {
                    const nextVal = e.target.value;
                    setCustomDefaultMode(false);
                    setDefaultModelDraft(nextVal);
                    if (isWebModelId(nextVal)) {
                      const cfg = resolveDefaultWebConfigForModel(nextVal);
                      setDefaultWebUrl(cfg.url);
                      setDefaultWebDesc(cfg.description);
                    }
                  }
                }}
                className="flex-1 min-w-[230px] px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg"
              >
                <optgroup label="Modelos por API (paralelismo HTTP simultáneo)">
                  {API_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                  <option value="__custom_api__">Otro modelo por API (ID personalizado)...</option>
                </optgroup>
                <optgroup label="Modelos Locales (llama-server --parallel 4)">
                  {LOCAL_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="Vía Web (Navegador + Gobernanza en Computador)">
                  {WEB_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </optgroup>
              </select>

              {customDefaultMode && (
                <input
                  type="text"
                  aria-label="ID de modelo API personalizado por defecto"
                  value={customDefaultInput}
                  onChange={(e) => setCustomDefaultInput(e.target.value)}
                  placeholder="Ej. gemini-2.5-flash-lite"
                  className="w-52 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                />
              )}

              <button
                type="submit"
                disabled={
                  applyingDefault || (customDefaultMode && !customDefaultInput.trim())
                }
                className="px-3.5 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                {applyingDefault
                  ? 'Aplicando...'
                  : `Aplicar por defecto a los ${lab.orgChart.length} puestos`}
              </button>
            </div>

            {!customDefaultMode && isWebModelId(defaultModelDraft) && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs">
                <div className="md:col-span-3">
                  <label htmlFor="org-default-web-url" className="block text-[11px] font-medium text-slate-600 mb-1">
                    URL de página LLM
                  </label>
                  <input
                    id="org-default-web-url"
                    type="text"
                    value={defaultWebUrl}
                    onChange={(e) => setDefaultWebUrl(e.target.value)}
                    placeholder="google.com"
                    className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div className="md:col-span-4">
                  <label htmlFor="org-default-web-desc" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Descripción (ej. ir a la seccion IA)
                  </label>
                  <input
                    id="org-default-web-desc"
                    type="text"
                    value={defaultWebDesc}
                    onChange={(e) => setDefaultWebDesc(e.target.value)}
                    placeholder="ir a la seccion IA"
                    className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                  />
                </div>
                <div className="md:col-span-2">
                  <label htmlFor="org-default-web-engine" className="block text-[11px] font-medium text-slate-600 mb-1">
                    Motor
                  </label>
                  <select
                    id="org-default-web-engine"
                    value={defaultWebEngine}
                    onChange={(e) => setDefaultWebEngine(e.target.value as WebBrowserEngine)}
                    className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="auto">Auto</option>
                    <option value="chromium">Chromium</option>
                    <option value="firefox">Firefox</option>
                  </select>
                </div>
                <div className="md:col-span-3 flex items-end pb-1">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={defaultWebGov}
                      onChange={(e) => setDefaultWebGov(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Gobernanza PC</span>
                  </label>
                </div>
              </div>
            )}
          </form>

          <div className="flex items-start gap-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3">
            <Cpu className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{parallelPlan.summary}</span>
          </div>
        </section>

        {/* Interactive Semantic-Zoom Org Chart */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Organigrama con Zoom Semántico ({lab.orgChart.length} puestos)
              </h2>
              <p className="text-xs text-slate-500">
                Acerca el zoom (rueda o botones) para pasar de vista Macro → Flujo y Conectores → Detalle Real (comandos, pensamientos, artefactos y memoria).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setZoom(0.78)}
                className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                  zoomTier === 'macro'
                    ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Macro
              </button>
              <button
                type="button"
                onClick={() => setZoom(1.12)}
                className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                  zoomTier === 'medio'
                    ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Conectores
              </button>
              <button
                type="button"
                onClick={() => setZoom(1.58)}
                className={`px-2 py-1 text-[11px] rounded border cursor-pointer ${
                  zoomTier === 'micro'
                    ? 'bg-blue-50 border-blue-300 text-blue-700 font-semibold'
                    : 'bg-slate-50 border-slate-200 text-slate-600'
                }`}
              >
                Detalle Real
              </button>
              <div className="flex items-center border border-slate-200 rounded-lg bg-slate-50 ml-1">
                <button
                  type="button"
                  aria-label="Alejar zoom"
                  onClick={() => setZoom((z) => Math.max(0.65, Number((z - 0.15).toFixed(2))))}
                  className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="px-2 text-[11px] font-mono tabular-nums text-slate-700">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  aria-label="Acercar zoom"
                  onClick={() => setZoom((z) => Math.min(2.1, Number((z + 0.15).toFixed(2))))}
                  className="p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Restablecer vista"
                  onClick={() => {
                    setZoom(1.0);
                    setPan({ x: 0, y: 0 });
                  }}
                  className="p-1.5 text-slate-600 hover:text-slate-900 border-l border-slate-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>

          <div
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.1 : -0.1;
                setZoom((z) => Math.min(2.1, Math.max(0.65, Number((z + delta).toFixed(2)))));
              }
            }}
            onMouseDown={(e) => {
              if ((e.target as HTMLElement).closest('button, a')) return;
              dragRef.current = {
                dragging: true,
                startX: e.clientX,
                startY: e.clientY,
                origX: pan.x,
                origY: pan.y,
              };
            }}
            onMouseMove={(e) => {
              if (!dragRef.current.dragging) return;
              setPan({
                x: dragRef.current.origX + (e.clientX - dragRef.current.startX),
                y: dragRef.current.origY + (e.clientY - dragRef.current.startY),
              });
            }}
            onMouseUp={() => {
              dragRef.current.dragging = false;
            }}
            onMouseLeave={() => {
              dragRef.current.dragging = false;
            }}
            className="relative w-full h-[460px] overflow-auto bg-slate-50 border border-slate-200 rounded-lg cursor-grab active:cursor-grabbing select-none"
          >
            <div
              className="relative origin-top-left transition-transform duration-150"
              style={{
                width: orgLayout.width,
                height: orgLayout.height,
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              }}
            >
              {/* Connection lines */}
              <svg
                width={orgLayout.width}
                height={orgLayout.height}
                className="absolute inset-0 pointer-events-none"
                aria-hidden="true"
              >
                {lab.orgChart.map((role) => {
                  if (!role.reportsToRoleId) return null;
                  const pFrom = orgLayout.positions.get(role.reportsToRoleId);
                  const pTo = orgLayout.positions.get(role.id);
                  if (!pFrom || !pTo) return null;
                  const x1 = pFrom.x + orgLayout.cardW / 2;
                  const y1 = pFrom.y + orgLayout.cardH;
                  const x2 = pTo.x + orgLayout.cardW / 2;
                  const y2 = pTo.y;
                  return (
                    <path
                      key={`line_${role.id}`}
                      d={`M ${x1} ${y1} C ${x1} ${(y1 + y2) / 2}, ${x2} ${(y1 + y2) / 2}, ${x2} ${y2}`}
                      fill="none"
                      stroke="#94a3b8"
                      strokeWidth="1.6"
                    />
                  );
                })}
              </svg>

              {/* Semantic LOD Agent Cards */}
              {lab.orgChart.map((role) => {
                const pos = orgLayout.positions.get(role.id);
                if (!pos) return null;
                const isSelected = selectedRole?.id === role.id;
                const roleActivities = (lab.activityStream || []).filter((a) => a.roleId === role.id);
                const roleTacit = lab.tacitKnowledge.filter((t) => t.roleId === role.id);
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => setSelectedRoleId(role.id)}
                    style={{
                      left: pos.x,
                      top: pos.y,
                      width: orgLayout.cardW,
                      minHeight: orgLayout.cardH,
                    }}
                    className={`absolute text-left rounded-xl border p-2.5 transition-shadow cursor-pointer flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'bg-blue-50/90 border-blue-600 shadow-sm ring-2 ring-blue-200'
                        : 'bg-white border-slate-300 hover:border-blue-400 shadow-2xs'
                    }`}
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-[11px] font-semibold text-slate-900 truncate">
                          {role.title}
                        </span>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            role.status === 'completado'
                              ? 'bg-emerald-500'
                              : role.status === 'trabajando'
                                ? 'bg-blue-500'
                                : 'bg-amber-500'
                          }`}
                        />
                      </div>
                      <div className="flex items-center justify-between gap-1 text-[10px] font-mono text-slate-600">
                        <span className="truncate">{role.name}</span>
                        <span className="shrink-0">
                          {role.employmentKind === 'temporal' ? 'Temporal' : 'Base'} · {role.deliverablesCount} entr.
                        </span>
                      </div>
                      <div className="text-[10px] font-mono text-blue-700 truncate">
                        {role.assignedModel}
                      </div>
                    </div>

                    {/* Level 2 (Conectores & Pensamiento actual) */}
                    {(zoomTier === 'medio' || zoomTier === 'micro') && (
                      <div className="pt-1.5 border-t border-slate-200/80 space-y-1">
                        {role.connectors && role.connectors.length > 0 && (
                          <div className="text-[9.5px] text-slate-700 leading-tight">
                            <span className="font-semibold text-slate-900">Conectores:</span>{' '}
                            {role.connectors.slice(0, 3).join(' · ')}
                          </div>
                        )}
                        {role.currentThought && (
                          <div className="text-[9.5px] text-slate-600 italic line-clamp-2 leading-tight">
                            “{role.currentThought}”
                          </div>
                        )}
                      </div>
                    )}

                    {/* Level 3 (Micro: Comandos reales, artefactos, criterios y memoria) */}
                    {zoomTier === 'micro' && (
                      <div className="pt-1.5 border-t border-slate-200 space-y-1 text-[9px]">
                        {role.lastCommand && (
                          <div className="font-mono bg-slate-900 text-emerald-300 rounded px-1.5 py-1 truncate">
                            $ {role.lastCommand}
                          </div>
                        )}
                        {role.latestArtifacts && role.latestArtifacts.length > 0 && (
                          <div className="text-slate-700 truncate">
                            <span className="font-semibold">Artefactos:</span>{' '}
                            {role.latestArtifacts.map((a) => a.split('/').pop()).join(', ')}
                          </div>
                        )}
                        <div className="flex items-center justify-between text-slate-500 font-mono">
                          <span>{roleActivities.length} eventos · {roleTacit.length} mem.</span>
                          <span className="text-blue-700">
                            {role.sandboxTier || resolveRoleSandboxPolicy(role).tier} · {role.experienceLevel || 'novato'}
                          </span>
                        </div>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="sticky bottom-2 left-2 inline-flex items-center gap-1.5 px-2.5 py-1 ml-2 bg-white/90 border border-slate-200 rounded-md text-[11px] text-slate-600 shadow-xs pointer-events-none">
              <Maximize2 className="w-3 h-3 text-blue-600" />
              <span>
                Nivel actual:{' '}
                <strong className="text-slate-900">
                  {zoomTier === 'macro'
                    ? 'Macro (Jerarquía)'
                    : zoomTier === 'medio'
                      ? 'Medio (Conectores y Pensamiento)'
                      : 'Micro (Comandos, Artefactos y Memoria)'}
                </strong>{' '}
                · Arrastra para mover
              </span>
            </div>
          </div>
        </section>

        {/* Engineering & Infrastructure Anti-Bottleneck Blueprint */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Ingeniería, arquitectura e infraestructura
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {lab.engineering.architectureStyle}
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 shrink-0">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Sin cuellos de botella</span>
            </span>
          </div>

          <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-3">
            {lab.engineering.optimizationSummary}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-900">
                Stack de infraestructura
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-600">
                {lab.engineering.infrastructureStack.map((item, i) => (
                  <li key={i} className="leading-relaxed">
                    • {item}
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-slate-900">
                Flujo de datos y validación
              </h3>
              <ol className="space-y-1.5 text-xs text-slate-600">
                {lab.engineering.dataFlowSteps.map((step, i) => (
                  <li key={i} className="leading-relaxed">
                    {step}
                  </li>
                ))}
              </ol>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900">
              Protecciones contra cuellos de botella
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Cuello detectado</th>
                    <th className="py-2 pr-3 font-medium">Mitigación de ingeniería</th>
                    <th className="py-2 font-medium text-right">Impacto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lab.engineering.bottleneckGuards.map((g, i) => (
                    <tr key={i}>
                      <td className="py-2.5 pr-3 text-slate-800 font-medium">
                        {g.bottleneck}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{g.mitigation}</td>
                      <td className="py-2.5 font-mono text-emerald-700 text-right whitespace-nowrap">
                        {g.impactMetric}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>

        {/* External Programs, Open-Source Tools & Measurement / Manipulation Controls */}
        {(lab.engineering.externalTools?.length || lab.engineering.measurementTools?.length) ? (
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-blue-600" aria-hidden="true" />
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Programas externos, open-source y medición/manipulación
                  </h2>
                  <p className="text-xs text-slate-500">
                    Derivados automáticamente de la complejidad de la tarea. Verifica, instala o desinstala herramientas locales y conectores.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {onRefreshResources && (
                  <button
                    type="button"
                    onClick={() => {
                      void onRefreshResources();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Refrescar PC</span>
                  </button>
                )}
                {onCleanRenderCache && (
                  <button
                    type="button"
                    onClick={() => {
                      void onCleanRenderCache();
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded hover:bg-amber-100 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Limpiar caché</span>
                  </button>
                )}
                <span className="text-xs font-mono text-slate-600 tabular-nums">
                  {(lab.engineering.externalTools || []).length} herramientas
                </span>
              </div>
            </div>

            {lab.computerResources && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px] bg-slate-50 border border-slate-200 rounded-lg p-3 font-mono text-slate-700">
                <div>CPU: {lab.computerResources.cpuCores} núcleos ({lab.computerResources.loadAvg1m})</div>
                <div>RAM libre: {lab.computerResources.ramFreeGb}/{lab.computerResources.ramTotalGb} GB</div>
                <div>Disco libre: {lab.computerResources.diskFreeGb} GB</div>
                <div>Caché TMP: {(lab.computerResources.tmpCacheBytes / (1024 * 1024)).toFixed(1)} MB</div>
              </div>
            )}

            {lab.engineering.measurementTools && lab.engineering.measurementTools.length > 0 && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
                <div className="text-xs font-semibold text-slate-900">
                  Herramientas de medición y control técnico activas
                </div>
                <ul className="grid grid-cols-1 md:grid-cols-2 gap-1.5 text-xs text-slate-700">
                  {lab.engineering.measurementTools.map((mt, idx) => (
                    <li key={idx} className="flex items-start gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{mt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {lab.engineering.externalTools && lab.engineering.externalTools.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {lab.engineering.externalTools.map((tool) => {
                  const busy = toolBusyId === tool.id;
                  const outMsg = toolOutputs[tool.id] || tool.notes;
                  return (
                    <div
                      key={tool.id}
                      className="p-3.5 border border-slate-200 rounded-lg space-y-2 flex flex-col justify-between"
                    >
                      <div className="space-y-1">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-900">{tool.name}</h3>
                          <span
                            className={`text-[10px] font-mono px-1.5 py-0.5 rounded shrink-0 ${
                              tool.status === 'instalado'
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : tool.status === 'desinstalado'
                                  ? 'bg-slate-100 text-slate-500 border border-slate-200'
                                  : 'bg-amber-50 text-amber-700 border border-amber-200'
                            }`}
                          >
                            {tool.status}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500 uppercase">
                          <span>{tool.category.replace(/_/g, ' ')}</span>
                          {tool.actionPlan && (
                            <span className="text-blue-700">plan: {tool.actionPlan}</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{tool.purpose}</p>
                        {tool.resourceImpact && (
                          <p className="text-[11px] font-mono text-slate-500">
                            Impacto: {tool.resourceImpact}
                          </p>
                        )}
                        {outMsg && (
                          <div className="text-[10px] font-mono bg-slate-900 text-slate-100 rounded p-2 break-all">
                            {outMsg}
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
                        {tool.checkCommand && (
                          <button
                            type="button"
                            disabled={busy || !onManageTool}
                            onClick={() => handleRunToolAction(tool.id, 'check')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
                          >
                            {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                            <span>Verificar</span>
                          </button>
                        )}
                        {tool.installCommand && (
                          <button
                            type="button"
                            disabled={busy || !onManageTool}
                            onClick={() => handleRunToolAction(tool.id, 'install')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Download className="w-3 h-3" />
                            <span>Instalar / Ejecutar</span>
                          </button>
                        )}
                        {tool.uninstallCommand && (
                          <button
                            type="button"
                            disabled={busy || !onManageTool}
                            onClick={() => handleRunToolAction(tool.id, 'uninstall')}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-red-700 bg-red-50 border border-red-200 rounded hover:bg-red-100 disabled:opacity-50 cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Desinstalar</span>
                          </button>
                        )}
                        {tool.repoOrUrl && (
                          <a
                            href={tool.repoOrUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="ml-auto inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
                          >
                            <span>Docs</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {lab.engineering.antiPatterns && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100 text-xs">
                <div className="p-3 bg-red-50/50 border border-red-200/70 rounded-lg space-y-1.5">
                  <div className="font-semibold text-red-900">Anti-patrones de diseño y técnicos bloqueados</div>
                  <ul className="space-y-1 text-red-800">
                    {[...lab.engineering.antiPatterns.design, ...lab.engineering.antiPatterns.technical]
                      .slice(0, 6)
                      .map((ap, i) => (
                        <li key={i}>✕ {ap}</li>
                      ))}
                  </ul>
                </div>
                <div className="p-3 bg-emerald-50/50 border border-emerald-200/70 rounded-lg space-y-1.5">
                  <div className="font-semibold text-emerald-900">Reglas obligatorias Ficha Técnica (README.md)</div>
                  <ul className="space-y-1 text-emerald-800">
                    {lab.engineering.antiPatterns.readmeMustInclude.map((ok, i) => (
                      <li key={i}>✓ {ok}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </section>
        ) : null}

        {/* Optimal Communication Channels */}
        <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-blue-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-slate-900">
              Canales óptimos de comunicación inter-agente
            </h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {lab.channels.map((ch) => (
              <div
                key={ch.id}
                className="p-3.5 border border-slate-200 rounded-lg space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">{ch.name}</h3>
                  <span className="text-[11px] font-mono text-slate-500">
                    {ch.maxHopLatencyLabel}
                  </span>
                </div>
                <p className="text-xs text-slate-600">{ch.purpose}</p>
                <div className="text-[11px] text-slate-500">
                  Protocolo: <span className="font-mono text-slate-700">{ch.protocol}</span> ·{' '}
                  {ch.participantRoleIds.length} roles
                </div>
                <div className="text-[11px] text-slate-700">
                  Anti-cuello: {ch.bottleneckMitigation}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Right Column: Selected Expert Agent Role Inspector */}
      <aside className="w-full lg:w-96 shrink-0 bg-white p-4 sm:p-6 lg:overflow-y-auto space-y-5">
        {selectedRole ? (
          <>
            <div className="space-y-1">
              <div className="text-xs font-mono text-slate-500">
                {selectedRole.department} · Nivel {selectedRole.tier} ·{' '}
                {selectedRole.employmentKind === 'temporal' ? 'Temporal por tarea' : 'Empleado base'}
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                {selectedRole.title}
              </h2>
              <div className="text-xs text-slate-600">
                Agente: <strong className="font-medium text-slate-900">{selectedRole.name}</strong>
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="role-model-select"
                  className="block text-xs font-medium text-slate-700"
                >
                  LLM asignado al puesto {savingRole ? '(guardando...)' : ''}
                </label>
                <span className="text-[11px] font-mono text-slate-500">
                  {isWebModelId(selectedRole.assignedModel)
                    ? 'Vía Web + PC'
                    : isLocalModelId(selectedRole.assignedModel)
                      ? 'Local llama-server'
                      : 'Vía API'}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 bg-slate-100 p-1 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => {
                    if (
                      isLocalModelId(selectedRole.assignedModel) ||
                      isWebModelId(selectedRole.assignedModel)
                    ) {
                      handleModelChange(selectedRole.id, 'gemini-4-hydrogen');
                    }
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                    !isLocalModelId(selectedRole.assignedModel) &&
                    !isWebModelId(selectedRole.assignedModel)
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Por API
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isLocalModelId(selectedRole.assignedModel)) {
                      handleModelChange(selectedRole.id, 'local-qwen3.5-2b-heretic');
                    }
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                    isLocalModelId(selectedRole.assignedModel)
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Modelo Local
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!isWebModelId(selectedRole.assignedModel)) {
                      const cfg = resolveDefaultWebConfigForModel(
                        'web-google-ia',
                        selectedRole.webLlmConfig
                      );
                      handleModelChange(selectedRole.id, 'web-google-ia', cfg);
                    }
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer transition-colors ${
                    isWebModelId(selectedRole.assignedModel)
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Vía Web
                </button>
              </div>

              {isWebModelId(selectedRole.assignedModel) ? (
                <div className="space-y-2.5 p-3 bg-slate-50 border border-slate-200 rounded-lg">
                  <select
                    id="role-model-select"
                    value={selectedRole.assignedModel}
                    disabled={savingRole}
                    onChange={(e) => {
                      const presetVal = e.target.value as ModelId;
                      const cfg = resolveDefaultWebConfigForModel(presetVal);
                      setRoleWebUrl(cfg.url);
                      setRoleWebDesc(cfg.description);
                      handleModelChange(selectedRole.id, presetVal, {
                        ...cfg,
                        computerGovernance: roleWebGov,
                      });
                    }}
                    className="w-full px-3 py-2 text-xs bg-white border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    {WEB_MODEL_PRESETS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                  </select>

                  <div>
                    <label
                      htmlFor="role-web-url"
                      className="block text-[11px] font-medium text-slate-600 mb-1"
                    >
                      URL (ej. google.com)
                    </label>
                    <input
                      id="role-web-url"
                      type="text"
                      value={roleWebUrl}
                      onChange={(e) => setRoleWebUrl(e.target.value)}
                      placeholder="google.com"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="role-web-description"
                      className="block text-[11px] font-medium text-slate-600 mb-1"
                    >
                      Descripción (ej. ir a la seccion IA)
                    </label>
                    <input
                      id="role-web-description"
                      type="text"
                      value={roleWebDesc}
                      onChange={(e) => setRoleWebDesc(e.target.value)}
                      placeholder="ir a la seccion IA"
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="role-web-engine"
                      className="block text-[11px] font-medium text-slate-600 mb-1"
                    >
                      Motor navegador
                    </label>
                    <select
                      id="role-web-engine"
                      value={roleWebEngine}
                      onChange={(e) => setRoleWebEngine(e.target.value as WebBrowserEngine)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md"
                    >
                      <option value="auto">Auto</option>
                      <option value="chromium">Chromium</option>
                      <option value="firefox">Firefox</option>
                    </select>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={roleWebGov}
                        onChange={(e) => setRoleWebGov(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      <span>Gobernanza PC</span>
                    </label>
                    <button
                      type="button"
                      disabled={savingRole}
                      onClick={() =>
                        handleModelChange(selectedRole.id, selectedRole.assignedModel, {
                          url: roleWebUrl.trim() || 'https://www.google.com',
                          description: roleWebDesc.trim() || 'ir a la seccion IA',
                          presetId: selectedRole.assignedModel,
                          computerGovernance: roleWebGov,
                          browserEngine: roleWebEngine,
                        })
                      }
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      Guardar Web
                    </button>
                  </div>
                </div>
              ) : !isLocalModelId(selectedRole.assignedModel) ? (
                <div className="space-y-2">
                  <select
                    id="role-model-select"
                    value={customRoleEditing ? '__custom_api__' : selectedRole.assignedModel}
                    disabled={savingRole}
                    onChange={(e) => {
                      if (e.target.value === '__custom_api__') {
                        setCustomRoleEditing(true);
                      } else {
                        setCustomRoleEditing(false);
                        handleModelChange(selectedRole.id, e.target.value as ModelId);
                      }
                    }}
                    className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                  >
                    {API_MODEL_PRESETS.map((m) => (
                      <option key={m.value} value={m.value}>
                        {m.label}
                      </option>
                    ))}
                    <option value="__custom_api__">Otro modelo por API (ID personalizado)...</option>
                  </select>

                  {customRoleEditing && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        aria-label="ID personalizado de modelo por API"
                        value={customRoleInput}
                        onChange={(e) => setCustomRoleInput(e.target.value)}
                        placeholder="Ej. gemini-2.5-flash-lite"
                        className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg"
                      />
                      <button
                        type="button"
                        disabled={savingRole || !customRoleInput.trim()}
                        onClick={() =>
                          handleModelChange(selectedRole.id, customRoleInput.trim() as ModelId)
                        }
                        className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                      >
                        Usar
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <select
                  id="role-model-select"
                  value={selectedRole.assignedModel}
                  disabled={savingRole}
                  onChange={(e) =>
                    handleModelChange(selectedRole.id, e.target.value as ModelId)
                  }
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  {LOCAL_MODEL_PRESETS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-900">Especialidad</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {selectedRole.specialty}
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Instrucción operativa del puesto
              </h3>
              <p className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
                {selectedRole.systemPrompt}
              </p>
            </div>

            <div className="space-y-1.5">
              <h3 className="text-xs font-semibold text-slate-900">
                Criterios obligatorios de validación
              </h3>
              <ul className="space-y-1.5 text-xs text-slate-700">
                {selectedRole.validationCriteria.map((c, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="font-mono text-emerald-700">✓</span>
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </div>

            {selectedRole.connectors && selectedRole.connectors.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900">
                  Programas externos y conectores del puesto
                </h3>
                <div className="flex flex-wrap gap-1.5">
                  {selectedRole.connectors.map((c, idx) => (
                    <span
                      key={idx}
                      className="text-[11px] font-mono px-2 py-0.5 bg-slate-100 border border-slate-200 rounded text-slate-700"
                    >
                      {c}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {selectedRole.currentThought && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900">
                  Pensamiento y estado actual
                </h3>
                <p className="text-xs text-slate-700 italic bg-amber-50/60 border border-amber-200/70 rounded-lg p-2.5 leading-relaxed">
                  {selectedRole.currentThought}
                </p>
              </div>
            )}

            {selectedRole.lastCommand && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Terminal className="w-3.5 h-3.5 text-slate-600" />
                  <span>Último comando ejecutado</span>
                </h3>
                <pre className="text-[11px] font-mono bg-slate-900 text-emerald-300 rounded-lg p-2.5 overflow-x-auto">
                  {selectedRole.lastCommand}
                </pre>
              </div>
            )}

            {selectedRole.latestArtifacts && selectedRole.latestArtifacts.length > 0 && (
              <div className="space-y-1.5">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <FileCode2 className="w-3.5 h-3.5 text-blue-600" />
                  <span>Artefactos recientes ({selectedRole.latestArtifacts.length})</span>
                </h3>
                <ul className="space-y-1 text-[11px] font-mono">
                  {selectedRole.latestArtifacts.map((art) => (
                    <li key={art} className="truncate">
                      <a
                        href={`/api/workspace/raw?path=${encodeURIComponent(art)}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline"
                      >
                        {art}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Sandbox & Sensory Profile */}
            {selectedRolePolicy && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                    <span>Sandbox (Privilegio Mínimo)</span>
                  </span>
                  <span className="font-mono text-[11px] text-blue-700">
                    {selectedRolePolicy.tier}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {selectedRolePolicy.description}
                </p>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 pt-1 border-t border-slate-200/70">
                  <span>
                    Nivel:{' '}
                    <strong className="text-slate-900 capitalize">
                      {selectedRole.experienceLevel || 'novato'}
                    </strong>{' '}
                    ({selectedRole.experiencePoints ?? 1} XP)
                  </span>
                  <span>
                    Sentidos: {(selectedRole.sensoryProfile || selectedRolePolicy.sensoryProfile).join(', ')}
                  </span>
                </div>
              </div>
            )}

            {/* Dynamic Toolbox: Known Tools */}
            {selectedRole.knownTools && selectedRole.knownTools.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Wrench className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>Caja de Herramientas Conocidas ({selectedRole.knownTools.length})</span>
                </h3>
                <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                  {selectedRole.knownTools.map((kt) => (
                    <div
                      key={kt.name}
                      className="p-2 bg-slate-50 border border-slate-200 rounded-lg text-[11px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono">
                        <span className="font-semibold text-slate-900 truncate">{kt.name}</span>
                        <span className="text-slate-500 shrink-0">
                          {kt.kind} · {kt.masteryCount}x ({Math.round(kt.successRate * 100)}%)
                        </span>
                      </div>
                      <p className="text-slate-600 leading-snug">{kt.description}</p>
                      {kt.verifiedCommand && (
                        <div className="font-mono text-[10px] text-emerald-700 truncate">
                          $ {kt.verifiedCommand}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Procedural Playbook (playbook.md) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <BookOpen className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
                  <span>Manual de Procedimientos (playbook.md)</span>
                </h3>
                {onUpdateRolePlaybook && (
                  <button
                    type="button"
                    disabled={savingPlaybook || !playbookDraft.trim()}
                    onClick={handleSavePlaybook}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    {savingPlaybook ? (
                      <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <Save className="w-3 h-3" aria-hidden="true" />
                    )}
                    <span>Guardar</span>
                  </button>
                )}
              </div>
              <textarea
                aria-label="Manual de procedimientos playbook.md"
                rows={7}
                value={playbookDraft}
                onChange={(e) => setPlaybookDraft(e.target.value)}
                readOnly={!onUpdateRolePlaybook}
                className="w-full px-2.5 py-2 text-[11px] font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              />
              {playbookSavedNote && (
                <p className="text-[11px] text-emerald-700">{playbookSavedNote}</p>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 text-xs text-slate-500">
              Herramientas autorizadas:{' '}
              <span className="font-mono text-slate-800">
                {selectedRole.allowedTools.join(' · ')}
              </span>
            </div>
          </>
        ) : null}
      </aside>
    </div>
  );
}

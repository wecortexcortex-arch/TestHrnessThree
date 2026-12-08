import {
  Activity,
  Clock,
  GitBranch,
  Play,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { filterMemoryEntries } from '../lib/agentUtils';
import type {
  DreamAction,
  DreamEngineStatus,
  HybridMemorySnapshot,
  MemoryEntry,
  TemporalEdgeRelation,
  TemporalNode,
  TemporalNodeKind,
  TemporalNodeState,
} from '../types';

interface MemoryViewProps {
  memories: MemoryEntry[];
  hybridMemory: HybridMemorySnapshot | null;
  dreamStatus: DreamEngineStatus | null;
  onSaveMemory: (payload: {
    id?: string;
    key: string;
    category: string;
    content: string;
    tags: string[];
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onSaveGraphNode: (payload: {
    key: string;
    label?: string;
    kind: TemporalNodeKind;
    summary: string;
    state: TemporalNodeState;
    tags?: string[];
    expectedVersion?: number;
  }) => Promise<void>;
  onCreateGraphEdge: (payload: {
    fromKeyOrId: string;
    toKeyOrId: string;
    relation: TemporalEdgeRelation;
    note?: string;
  }) => Promise<void>;
  onTriggerDream: () => Promise<void>;
  onUpdateDreamAction: (
    action: DreamAction,
    status: DreamAction['status']
  ) => Promise<void>;
}

type MemorySubTab = 'graph' | 'dream' | 'records';

function getStateStyles(state: TemporalNodeState): {
  fill: string;
  stroke: string;
  badge: string;
  label: string;
} {
  switch (state) {
    case 'completed':
      return {
        fill: '#ecfdf5',
        stroke: '#059669',
        badge: 'text-emerald-700 bg-emerald-50 border-emerald-200',
        label: 'completado',
      };
    case 'pending':
      return {
        fill: '#fffbeb',
        stroke: '#d97706',
        badge: 'text-amber-700 bg-amber-50 border-amber-200',
        label: 'pendiente',
      };
    case 'blocked':
      return {
        fill: '#fef2f2',
        stroke: '#dc2626',
        badge: 'text-red-700 bg-red-50 border-red-200',
        label: 'bloqueado',
      };
    case 'archived':
      return {
        fill: '#f8fafc',
        stroke: '#94a3b8',
        badge: 'text-slate-600 bg-slate-100 border-slate-200',
        label: 'archivado',
      };
    default:
      return {
        fill: '#eff6ff',
        stroke: '#2563eb',
        badge: 'text-blue-700 bg-blue-50 border-blue-200',
        label: 'activo',
      };
  }
}

export function MemoryView({
  memories,
  hybridMemory,
  dreamStatus,
  onSaveMemory,
  onDeleteMemory,
  onSaveGraphNode,
  onCreateGraphEdge,
  onTriggerDream,
  onUpdateDreamAction,
}: MemoryViewProps) {
  const [subTab, setSubTab] = useState<MemorySubTab>('graph');

  // --- Classic Records State ---
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('todas');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [keyInput, setKeyInput] = useState('');
  const [categoryInput, setCategoryInput] = useState('proyecto');
  const [tagsInput, setTagsInput] = useState('');
  const [contentInput, setContentInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // --- Temporal Graph State ---
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [nodeKey, setNodeKey] = useState('');
  const [nodeLabel, setNodeLabel] = useState('');
  const [nodeKind, setNodeKind] = useState<TemporalNodeKind>('task');
  const [nodeState, setNodeState] = useState<TemporalNodeState>('active');
  const [nodeSummary, setNodeSummary] = useState('');
  const [nodeTags, setNodeTags] = useState('');
  const [expectedVersion, setExpectedVersion] = useState<number | undefined>(undefined);
  const [graphError, setGraphError] = useState<string | null>(null);
  const [savingNode, setSavingNode] = useState(false);

  // --- Edge Form State ---
  const [edgeFrom, setEdgeFrom] = useState('');
  const [edgeTo, setEdgeTo] = useState('');
  const [edgeRelation, setEdgeRelation] = useState<TemporalEdgeRelation>('next_step');

  // --- Dreaming State ---
  const [runningDream, setRunningDream] = useState(false);
  const [dreamError, setDreamError] = useState<string | null>(null);

  const activeNodes = useMemo(
    () => (hybridMemory?.nodes || []).filter((n) => n.validTo === null),
    [hybridMemory]
  );

  const activeEdges = useMemo(
    () => (hybridMemory?.edges || []).filter((e) => e.validTo === null),
    [hybridMemory]
  );

  const proposedActions = useMemo(
    () => (hybridMemory?.dreamActions || []).filter((a) => a.status === 'proposed'),
    [hybridMemory]
  );

  const selectedNode: TemporalNode | undefined = useMemo(() => {
    if (selectedNodeId) {
      return activeNodes.find((n) => n.id === selectedNodeId);
    }
    return activeNodes[0];
  }, [activeNodes, selectedNodeId]);

  // Deterministic circular/radial layout for SVG graph canvas
  const graphLayout = useMemo(() => {
    const visible = activeNodes.slice(0, 10);
    const cx = 340;
    const cy = 165;
    const rx = 225;
    const ry = 108;
    const positions = new Map<string, { x: number; y: number }>();
    visible.forEach((n, idx) => {
      if (visible.length === 1) {
        positions.set(n.id, { x: cx, y: cy });
      } else {
        const angle = -Math.PI / 2 + (idx * 2 * Math.PI) / visible.length;
        positions.set(n.id, {
          x: Math.round(cx + Math.cos(angle) * rx),
          y: Math.round(cy + Math.sin(angle) * ry),
        });
      }
    });
    return { visible, positions };
  }, [activeNodes]);

  const categories = useMemo(() => {
    const set = new Set<string>(['todas']);
    for (const m of memories) {
      if (m.category) set.add(m.category);
    }
    return Array.from(set);
  }, [memories]);

  const filtered = useMemo(
    () => filterMemoryEntries(memories, query, categoryFilter),
    [memories, query, categoryFilter]
  );

  const resetForm = () => {
    setEditingId(undefined);
    setKeyInput('');
    setCategoryInput('proyecto');
    setTagsInput('');
    setContentInput('');
    setFormError(null);
  };

  const handleEditRecord = (entry: MemoryEntry) => {
    setEditingId(entry.id);
    setKeyInput(entry.key);
    setCategoryInput(entry.category);
    setTagsInput(entry.tags.join(', '));
    setContentInput(entry.content);
    setFormError(null);
  };

  const handleSubmitRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!keyInput.trim() || !contentInput.trim()) {
      setFormError('Debes indicar una clave y un contenido.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await onSaveMemory({
        id: editingId,
        key: keyInput.trim(),
        category: categoryInput.trim() || 'general',
        content: contentInput.trim(),
        tags: tagsInput
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const loadNodeIntoEditor = (node: TemporalNode) => {
    setSelectedNodeId(node.id);
    setNodeKey(node.key);
    setNodeLabel(node.label);
    setNodeKind(node.kind);
    setNodeState(node.state);
    setNodeSummary(node.summary);
    setNodeTags(node.tags.join(', '));
    setExpectedVersion(node.version);
    setGraphError(null);
  };

  const resetNodeEditor = () => {
    setNodeKey('');
    setNodeLabel('');
    setNodeKind('task');
    setNodeState('active');
    setNodeSummary('');
    setNodeTags('');
    setExpectedVersion(undefined);
    setGraphError(null);
  };

  const handleSubmitNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nodeKey.trim() || !nodeSummary.trim()) {
      setGraphError('Debes indicar clave y resumen del nodo.');
      return;
    }
    setSavingNode(true);
    setGraphError(null);
    try {
      await onSaveGraphNode({
        key: nodeKey.trim(),
        label: nodeLabel.trim() || nodeKey.trim(),
        kind: nodeKind,
        summary: nodeSummary.trim(),
        state: nodeState,
        tags: nodeTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
        expectedVersion,
      });
      resetNodeEditor();
    } catch (err) {
      setGraphError(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingNode(false);
    }
  };

  const handleSubmitEdge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!edgeFrom || !edgeTo) return;
    setGraphError(null);
    try {
      await onCreateGraphEdge({
        fromKeyOrId: edgeFrom,
        toKeyOrId: edgeTo,
        relation: edgeRelation,
      });
      setEdgeFrom('');
      setEdgeTo('');
    } catch (err) {
      setGraphError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunDreamNow = async () => {
    setRunningDream(true);
    setDreamError(null);
    try {
      await onTriggerDream();
    } catch (err) {
      setDreamError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningDream(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col h-full min-h-0 bg-slate-50 overflow-hidden">
      {/* Header Bar */}
      <div className="px-6 py-3.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h1 className="text-base font-semibold text-slate-900">
            Memoria híbrida · Grafo temporal y subconsciente
          </h1>
          <p className="text-xs text-slate-500 tabular-nums">
            {activeNodes.length} nodos activos · {activeEdges.length} relaciones ·{' '}
            {proposedActions.length} acciones pendientes de Dreaming · rev{' '}
            {hybridMemory?.version ?? 1}
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setSubTab('graph')}
            aria-pressed={subTab === 'graph'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'graph'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Grafo Temporal</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('dream')}
            aria-pressed={subTab === 'dream'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'dream'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Dreaming ({proposedActions.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setSubTab('records')}
            aria-pressed={subTab === 'records'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              subTab === 'records'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Registros ({memories.length})</span>
          </button>
        </div>
      </div>

      {/* Subtab 1: Temporal Graph */}
      {subTab === 'graph' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
          <div className="lg:flex-1 lg:overflow-y-auto p-4 sm:p-6 space-y-5 border-b lg:border-b-0 lg:border-r border-slate-200">
            {/* SVG Graph Canvas */}
            <div className="bg-white border border-slate-200 rounded-xl p-4">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                  Mapa de estado y concurrencia
                </h2>
                <span className="text-xs text-slate-500">
                  Haz clic en un nodo para inspeccionar o crear nueva versión
                </span>
              </div>
              <div className="w-full overflow-x-auto">
                <svg
                  viewBox="0 0 680 330"
                  className="w-full min-w-[520px] h-72 bg-slate-50 rounded-lg border border-slate-100"
                  role="img"
                  aria-label="Grafo temporal de nodos y relaciones"
                >
                  <defs>
                    <marker
                      id="arrow-edge"
                      viewBox="0 0 10 10"
                      refX="9"
                      refY="5"
                      markerWidth="6"
                      markerHeight="6"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b" />
                    </marker>
                  </defs>

                  {activeEdges.map((edge) => {
                    const p1 = graphLayout.positions.get(edge.fromNodeId);
                    const p2 = graphLayout.positions.get(edge.toNodeId);
                    if (!p1 || !p2) return null;
                    const dx = p2.x - p1.x;
                    const dy = p2.y - p1.y;
                    const len = Math.hypot(dx, dy) || 1;
                    const sx = p1.x + (dx / len) * 44;
                    const sy = p1.y + (dy / len) * 24;
                    const ex = p2.x - (dx / len) * 48;
                    const ey = p2.y - (dy / len) * 26;
                    const mx = (sx + ex) / 2;
                    const my = (sy + ey) / 2;
                    return (
                      <g key={edge.id}>
                        <line
                          x1={sx}
                          y1={sy}
                          x2={ex}
                          y2={ey}
                          stroke="#94a3b8"
                          strokeWidth="1.5"
                          markerEnd="url(#arrow-edge)"
                        />
                        <text
                          x={mx}
                          y={my - 4}
                          textAnchor="middle"
                          fontSize="9"
                          fill="#475569"
                          fontFamily="monospace"
                        >
                          {edge.relation}
                        </text>
                      </g>
                    );
                  })}

                  {graphLayout.visible.map((node) => {
                    const pos = graphLayout.positions.get(node.id);
                    if (!pos) return null;
                    const st = getStateStyles(node.state);
                    const isSelected = selectedNode?.id === node.id;
                    const shortLabel =
                      node.label.length > 20 ? `${node.label.slice(0, 18)}…` : node.label;
                    return (
                      <g
                        key={node.id}
                        transform={`translate(${pos.x}, ${pos.y})`}
                        onClick={() => loadNodeIntoEditor(node)}
                        className="cursor-pointer"
                      >
                        <rect
                          x="-74"
                          y="-24"
                          width="148"
                          height="48"
                          rx="10"
                          fill={st.fill}
                          stroke={isSelected ? '#0f172a' : st.stroke}
                          strokeWidth={isSelected ? '2.5' : '1.5'}
                        />
                        <text
                          x="0"
                          y="-4"
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="600"
                          fill="#0f172a"
                        >
                          {shortLabel}
                        </text>
                        <text
                          x="0"
                          y="12"
                          textAnchor="middle"
                          fontSize="9"
                          fontFamily="monospace"
                          fill="#475569"
                        >
                          {node.kind} · v{node.version} · {st.label}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Active Nodes Cards */}
            <div className="space-y-3">
              <h2 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Nodos temporales vigentes ({activeNodes.length})
              </h2>
              {activeNodes.map((node) => {
                const st = getStateStyles(node.state);
                return (
                  <div
                    key={node.id}
                    className={`p-4 bg-white border rounded-lg space-y-1.5 ${
                      selectedNode?.id === node.id
                        ? 'border-blue-500 ring-1 ring-blue-500'
                        : 'border-slate-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-mono font-semibold text-slate-900">
                            {node.key}
                          </span>
                          <span
                            className={`text-[11px] font-medium px-2 py-0.5 rounded border ${st.badge}`}
                          >
                            {st.label}
                          </span>
                          <span className="text-[11px] font-mono text-slate-500">
                            v{node.version} · {node.kind} · {node.ownerAgent}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                          Válido desde: {new Date(node.validFrom).toLocaleString('es-ES')}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => loadNodeIntoEditor(node)}
                        className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer shrink-0"
                      >
                        Versionar
                      </button>
                    </div>
                    <p className="text-sm text-slate-700 leading-relaxed">{node.summary}</p>
                  </div>
                );
              })}
            </div>

            {/* Temporal Event Timeline */}
            <div className="bg-white border border-slate-200 rounded-lg p-4 space-y-2">
              <h2 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Bitácora temporal reciente
              </h2>
              {(hybridMemory?.events || []).slice(0, 8).map((ev) => (
                <div
                  key={ev.id}
                  className="flex items-start justify-between gap-3 text-xs py-1.5 border-b border-slate-100 last:border-b-0"
                >
                  <span className="text-slate-700">
                    <strong className="font-mono text-slate-900">{ev.actor}</strong>: {ev.summary}
                  </span>
                  <span className="text-slate-400 tabular-nums shrink-0">
                    {new Date(ev.timestamp).toLocaleTimeString('es-ES')}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Right: Node Versioning & Edge Creation */}
          <div className="w-full lg:w-96 shrink-0 bg-white p-4 sm:p-6 lg:overflow-y-auto space-y-6">
            <div>
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-semibold text-slate-900">
                  {expectedVersion
                    ? `Actualizar nodo (espera v${expectedVersion})`
                    : 'Crear nodo temporal'}
                </h2>
                {expectedVersion !== undefined && (
                  <button
                    type="button"
                    onClick={resetNodeEditor}
                    className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    Nuevo
                  </button>
                )}
              </div>

              <form onSubmit={handleSubmitNode} className="space-y-3">
                <div>
                  <label htmlFor="node-key" className="block text-xs font-medium text-slate-700 mb-1">
                    Clave del nodo
                  </label>
                  <input
                    id="node-key"
                    type="text"
                    value={nodeKey}
                    onChange={(e) => setNodeKey(e.target.value)}
                    placeholder="ej. tarea_voz_en_off"
                    className="w-full px-3 py-1.5 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label htmlFor="node-kind" className="block text-xs font-medium text-slate-700 mb-1">
                      Tipo
                    </label>
                    <select
                      id="node-kind"
                      value={nodeKind}
                      onChange={(e) => setNodeKind(e.target.value as TemporalNodeKind)}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      <option value="task">task</option>
                      <option value="artifact">artifact</option>
                      <option value="fact">fact</option>
                      <option value="capability">capability</option>
                      <option value="decision">decision</option>
                      <option value="insight">insight</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="node-state" className="block text-xs font-medium text-slate-700 mb-1">
                      Estado
                    </label>
                    <select
                      id="node-state"
                      value={nodeState}
                      onChange={(e) => setNodeState(e.target.value as TemporalNodeState)}
                      className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                    >
                      <option value="active">active</option>
                      <option value="pending">pending</option>
                      <option value="blocked">blocked</option>
                      <option value="completed">completed</option>
                      <option value="archived">archived</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="node-label" className="block text-xs font-medium text-slate-700 mb-1">
                    Etiqueta legible
                  </label>
                  <input
                    id="node-label"
                    type="text"
                    value={nodeLabel}
                    onChange={(e) => setNodeLabel(e.target.value)}
                    placeholder="Nombre corto"
                    className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>

                <div>
                  <label htmlFor="node-summary" className="block text-xs font-medium text-slate-700 mb-1">
                    Estado y contexto de continuación
                  </label>
                  <textarea
                    id="node-summary"
                    rows={4}
                    value={nodeSummary}
                    onChange={(e) => setNodeSummary(e.target.value)}
                    placeholder="Describe el estado actual para que el próximo agente continúe..."
                    className="w-full px-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg"
                  />
                </div>

                {graphError && (
                  <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                    {graphError}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingNode}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  <span>{savingNode ? 'Guardando...' : expectedVersion ? 'Guardar nueva versión' : 'Crear nodo'}</span>
                </button>
              </form>
            </div>

            <div className="pt-5 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide mb-3">
                Enlazar relación causal
              </h3>
              <form onSubmit={handleSubmitEdge} className="space-y-2.5">
                <select
                  aria-label="Nodo origen"
                  value={edgeFrom}
                  onChange={(e) => setEdgeFrom(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">Selecciona origen...</option>
                  {activeNodes.map((n) => (
                    <option key={n.id} value={n.key}>
                      {n.key}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Tipo de relación"
                  value={edgeRelation}
                  onChange={(e) => setEdgeRelation(e.target.value as TemporalEdgeRelation)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="next_step">next_step</option>
                  <option value="depends_on">depends_on</option>
                  <option value="produces">produces</option>
                  <option value="blocks">blocks</option>
                  <option value="related_to">related_to</option>
                  <option value="resolved_by">resolved_by</option>
                </select>
                <select
                  aria-label="Nodo destino"
                  value={edgeTo}
                  onChange={(e) => setEdgeTo(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg"
                >
                  <option value="">Selecciona destino...</option>
                  {activeNodes.map((n) => (
                    <option key={n.id} value={n.key}>
                      {n.key}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={!edgeFrom || !edgeTo}
                  className="w-full px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 cursor-pointer"
                >
                  Conectar nodos
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* Subtab 2: Dreaming / Subconscious Engine */}
      {subTab === 'dream' && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <Activity className="w-4 h-4 text-blue-600" aria-hidden="true" />
                <h2 className="text-sm font-semibold text-slate-900">
                  Motor de Consolidación Subconsciente ("Dreaming")
                </h2>
              </div>
              <p className="text-xs text-slate-600 tabular-nums">
                Inactividad actual: {dreamStatus?.idleSeconds ?? 0}s (umbral automático:{' '}
                {dreamStatus?.idleThresholdSeconds ?? 25}s) · Último ciclo:{' '}
                {dreamStatus?.lastDreamAt
                  ? new Date(dreamStatus.lastDreamAt).toLocaleString('es-ES')
                  : 'Pendiente'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleRunDreamNow}
              disabled={runningDream}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Sparkles className="w-4 h-4" aria-hidden="true" />
              <span>{runningDream ? 'Consolidando...' : 'Ejecutar Dreaming ahora'}</span>
            </button>
          </div>

          {dreamError && (
            <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
              {dreamError}
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Proposed Subconscious Actions */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Acciones generadas en segundo plano ({proposedActions.length})
              </h3>
              {proposedActions.length === 0 ? (
                <div className="p-6 bg-white border border-slate-200 rounded-lg text-center text-xs text-slate-500">
                  No hay acciones pendientes. Ejecuta Dreaming ahora o deja el sistema inactivo para generar nuevas propuestas.
                </div>
              ) : (
                proposedActions.map((action) => (
                  <div
                    key={action.id}
                    className="p-4 bg-white border border-slate-200 rounded-lg space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span
                          className={`inline-block text-[11px] font-medium px-2 py-0.5 rounded border mb-1 ${
                            action.priority === 'alta'
                              ? 'text-red-700 bg-red-50 border-red-200'
                              : action.priority === 'media'
                                ? 'text-amber-700 bg-amber-50 border-amber-200'
                                : 'text-slate-600 bg-slate-100 border-slate-200'
                          }`}
                        >
                          prioridad {action.priority}
                        </span>
                        <h4 className="text-sm font-semibold text-slate-900">{action.title}</h4>
                      </div>
                      <button
                        type="button"
                        onClick={() => onUpdateDreamAction(action, 'dismissed')}
                        aria-label={`Descartar acción '${action.title}'`}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded cursor-pointer"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{action.rationale}</p>
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-xs font-mono text-slate-700">
                      {action.suggestedPrompt}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={() => onUpdateDreamAction(action, 'executed')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Ejecutar en chat</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Recent Consolidation Cycles */}
            <div className="space-y-3">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wide">
                Historial de consolidación (Dream Logs)
              </h3>
              {(hybridMemory?.dreamLogs || []).length === 0 ? (
                <div className="p-6 bg-white border border-slate-200 rounded-lg text-center text-xs text-slate-500">
                  Todavía no se han ejecutado ciclos de consolidación.
                </div>
              ) : (
                (hybridMemory?.dreamLogs || []).map((log) => (
                  <div
                    key={log.id}
                    className="p-4 bg-white border border-slate-200 rounded-lg space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs text-slate-500">
                      <span className="font-mono font-medium text-slate-800">
                        trigger: {log.trigger}
                      </span>
                      <span className="tabular-nums">
                        {new Date(log.timestamp).toLocaleString('es-ES')}
                      </span>
                    </div>
                    <p className="text-sm text-slate-700">{log.summary}</p>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Subtab 3: Classic Memory Records */}
      {subTab === 'records' && (
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-y-auto lg:overflow-hidden">
          <div className="lg:flex-1 flex flex-col min-w-0 border-b lg:border-b-0 lg:border-r border-slate-200">
            <div className="px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="relative">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <label htmlFor="memory-search" className="sr-only">
                    Buscar en memoria
                  </label>
                  <input
                    id="memory-search"
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar clave o contenido..."
                    className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                  />
                </div>

                <label htmlFor="memory-category-filter" className="sr-only">
                  Filtrar por categoría
                </label>
                <select
                  id="memory-category-filter"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="text-xs bg-white border border-slate-200 rounded-md px-2.5 py-1.5 text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  {categories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat === 'todas' ? 'Todas las categorías' : cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-3">
              {filtered.length === 0 ? (
                <div className="p-8 text-center bg-white border border-slate-200 rounded-lg">
                  <p className="text-sm font-medium text-slate-900 mb-1">
                    No hay registros de memoria que coincidan
                  </p>
                  <p className="text-xs text-slate-500">
                    Crea una entrada en el panel lateral o pídele al agente que guarde información desde la conversación.
                  </p>
                </div>
              ) : (
                filtered.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-4 bg-white border border-slate-200 rounded-lg space-y-2"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <h2 className="text-sm font-mono font-semibold text-slate-900 truncate">
                          {entry.key}
                        </h2>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                          <span>{entry.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>origen: {entry.source}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">
                            {new Date(entry.updatedAt).toLocaleString('es-ES')}
                          </span>
                          {entry.tags.length > 0 && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{entry.tags.join(', ')}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleEditRecord(entry)}
                          className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                        >
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteMemory(entry.id)}
                          aria-label={`Eliminar memoria '${entry.key}'`}
                          className="p-1.5 text-slate-400 hover:text-red-600 rounded-md cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <p className="text-sm text-slate-700 whitespace-pre-wrap break-words leading-relaxed">
                      {entry.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="w-full lg:w-96 shrink-0 bg-white p-4 sm:p-6 lg:overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId ? 'Editar memoria' : 'Agregar registro a memoria'}
              </h2>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Cancelar
                </button>
              )}
            </div>

            <form onSubmit={handleSubmitRecord} className="space-y-4">
              <div>
                <label htmlFor="mem-key" className="block text-xs font-medium text-slate-700 mb-1">
                  Clave identificadora
                </label>
                <input
                  id="mem-key"
                  type="text"
                  value={keyInput}
                  onChange={(e) => setKeyInput(e.target.value)}
                  placeholder="ej. preferencias_usuario"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>

              <div>
                <label
                  htmlFor="mem-category"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Categoría
                </label>
                <input
                  id="mem-category"
                  type="text"
                  value={categoryInput}
                  onChange={(e) => setCategoryInput(e.target.value)}
                  placeholder="proyecto, sistema, contexto..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>

              <div>
                <label htmlFor="mem-tags" className="block text-xs font-medium text-slate-700 mb-1">
                  Etiquetas (separadas por coma)
                </label>
                <input
                  id="mem-tags"
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder="drive, blender, notas"
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>

              <div>
                <label
                  htmlFor="mem-content"
                  className="block text-xs font-medium text-slate-700 mb-1"
                >
                  Contenido
                </label>
                <textarea
                  id="mem-content"
                  rows={6}
                  value={contentInput}
                  onChange={(e) => setContentInput(e.target.value)}
                  placeholder="Información persistente que el agente podrá consultar..."
                  className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>

              {formError && (
                <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={saving}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                <span>
                  {saving ? 'Guardando...' : editingId ? 'Actualizar memoria' : 'Guardar en memoria'}
                </span>
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

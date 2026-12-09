import {
  AlertTriangle,
  Bot,
  Database,
  ExternalLink,
  Link2,
  Loader2,
  Mail,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  User,
  Wrench,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import {
  API_MODEL_PRESETS,
  LOCAL_MODEL_PRESETS,
  WEB_MODEL_PRESETS,
  isWebModelId,
  resolveDefaultWebConfigForModel,
} from '../lib/labEngine';
import type {
  LabEnterprise,
  LabIntelEntity,
  LabIntelEntityKind,
  LabIntelRelationType,
  LabIsolatedMemoryState,
  ModelId,
  ToolExecutionTrace,
  WebBrowserEngine,
  WebLlmConfig,
} from '../types';

interface LabWorkspaceConsoleProps {
  lab: LabEnterprise;
  isolatedState: LabIsolatedMemoryState | null;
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
  children: ReactNode; // Existing unified agent channel + tacit ledger panel
}

type ConsoleTab = 'chat' | 'memory' | 'crm' | 'channels';

const INTEL_KINDS: Array<{ id: 'all' | LabIntelEntityKind; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'persona', label: 'Personas / Autores' },
  { id: 'creador', label: 'Creadores' },
  { id: 'canal', label: 'Canales' },
  { id: 'articulo', label: 'Artículos' },
  { id: 'video', label: 'Videos' },
  { id: 'competidor', label: 'Competencia' },
  { id: 'organizacion', label: 'Organizaciones' },
];

const RELATION_TYPES: Array<{ id: LabIntelRelationType; label: string }> = [
  { id: 'autor_de', label: 'autor_de' },
  { id: 'creador_de', label: 'creador_de' },
  { id: 'contacto_de', label: 'contacto_de' },
  { id: 'competidor_de', label: 'competidor_de' },
  { id: 'pertenece_a', label: 'pertenece_a' },
  { id: 'referenciado_en', label: 'referenciado_en' },
];

export function LabWorkspaceConsole({
  lab,
  isolatedState,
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
  children,
}: LabWorkspaceConsoleProps) {
  const [activeTab, setActiveTab] = useState<ConsoleTab>('chat');

  // --- Isolated Lab Chat State ---
  const [chatPrompt, setChatPrompt] = useState('');
  const [chatRoleId, setChatRoleId] = useState<string>(lab.orgChart[0]?.id || '');
  const [chatModel, setChatModel] = useState<ModelId>(
    lab.defaultModel || lab.orgChart[0]?.assignedModel || 'gemini-4-hydrogen'
  );
  const [chatWebUrl, setChatWebUrl] = useState<string>(
    lab.defaultWebLlmConfig?.url || 'https://www.google.com'
  );
  const [chatWebDesc, setChatWebDesc] = useState<string>(
    lab.defaultWebLlmConfig?.description || 'ir a la seccion IA'
  );
  const [chatWebEngine, setChatWebEngine] = useState<WebBrowserEngine>(
    lab.defaultWebLlmConfig?.browserEngine || 'auto'
  );
  const [chatError, setChatError] = useState<string | null>(null);

  // --- Isolated KV Memory State ---
  const [memKey, setMemKey] = useState('');
  const [memCategory, setMemCategory] = useState('negocio');
  const [memContent, setMemContent] = useState('');
  const [memTags, setMemTags] = useState('');
  const [memQuery, setMemQuery] = useState('');
  const [savingMem, setSavingMem] = useState(false);

  // --- CRM / Verified Source Intel State ---
  const [intelFilter, setIntelFilter] = useState<'all' | LabIntelEntityKind>('all');
  const [editingEntityId, setEditingEntityId] = useState<string | undefined>(undefined);
  const [entKind, setEntKind] = useState<LabIntelEntityKind>('competidor');
  const [entName, setEntName] = useState('');
  const [entRoleOrCat, setEntRoleOrCat] = useState('');
  const [entEmail, setEntEmail] = useState('');
  const [entPhone, setEntPhone] = useState('');
  const [entChannel, setEntChannel] = useState('');
  const [entSubs, setEntSubs] = useState('');
  const [entWebsite, setEntWebsite] = useState('');
  const [entSocial, setEntSocial] = useState('');
  const [entSourceUrl, setEntSourceUrl] = useState('');
  const [entSourceTitle, setEntSourceTitle] = useState('');
  const [entNotes, setEntNotes] = useState('');
  const [autoSearchMissing, setAutoSearchMissing] = useState(true);
  const [savingIntel, setSavingIntel] = useState(false);
  const [intelFeedback, setIntelFeedback] = useState<string | null>(null);

  // --- CRM Relationship Composer State ---
  const [relFromId, setRelFromId] = useState('');
  const [relToId, setRelToId] = useState('');
  const [relType, setRelType] = useState<LabIntelRelationType>('competidor_de');
  const [relNote, setRelNote] = useState('');
  const [savingRel, setSavingRel] = useState(false);

  const chatMessages = isolatedState?.chatMessages || [];
  const memories = isolatedState?.memories || [];
  const graphNodes = isolatedState?.graph?.nodes || [];
  const roleExpertise = isolatedState?.roleExpertise || [];
  const intelEntities = isolatedState?.intelEntities || [];
  const intelRelations = isolatedState?.intelRelations || [];

  const filteredMemories = memories.filter((m) => {
    if (!memQuery.trim()) return true;
    const q = memQuery.toLowerCase();
    return (
      m.key.toLowerCase().includes(q) ||
      m.content.toLowerCase().includes(q) ||
      m.category.toLowerCase().includes(q)
    );
  });

  const filteredEntities = intelEntities.filter(
    (e) => intelFilter === 'all' || e.kind === intelFilter
  );

  const entityNameMap = new Map(intelEntities.map((e) => [e.id, e.name]));

  const handleSendChatSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSendLabChat || !chatPrompt.trim() || isRunningLabChat) return;
    const text = chatPrompt.trim();
    setChatPrompt('');
    setChatError(null);
    try {
      await onSendLabChat({
        prompt: text,
        model: chatModel,
        roleId: chatRoleId || undefined,
        ...(isWebModelId(chatModel)
          ? {
              webLlmConfig: {
                url: chatWebUrl.trim() || 'https://www.google.com',
                description: chatWebDesc.trim() || 'ir a la seccion IA',
                presetId: chatModel,
                computerGovernance: true,
                browserEngine: chatWebEngine,
              },
            }
          : {}),
      });
    } catch (err) {
      setChatError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveMemorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveLabMemory || !memKey.trim() || !memContent.trim() || savingMem) return;
    setSavingMem(true);
    try {
      await onSaveLabMemory({
        key: memKey.trim(),
        category: memCategory.trim() || 'negocio',
        content: memContent.trim(),
        tags: memTags
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean),
      });
      setMemKey('');
      setMemContent('');
      setMemTags('');
    } finally {
      setSavingMem(false);
    }
  };

  const resetIntelForm = () => {
    setEditingEntityId(undefined);
    setEntName('');
    setEntRoleOrCat('');
    setEntEmail('');
    setEntPhone('');
    setEntChannel('');
    setEntSubs('');
    setEntWebsite('');
    setEntSocial('');
    setEntSourceUrl('');
    setEntSourceTitle('');
    setEntNotes('');
  };

  const loadEntityForEdit = (ent: LabIntelEntity) => {
    setEditingEntityId(ent.id);
    setEntKind(ent.kind);
    setEntName(ent.name);
    setEntRoleOrCat(ent.roleOrCategory || '');
    setEntEmail(ent.email || '');
    setEntPhone(ent.phone || '');
    setEntChannel(ent.channelName || '');
    setEntSubs(ent.subscribersCount || '');
    setEntWebsite(ent.website || '');
    setEntSocial(ent.socialHandle || '');
    setEntSourceUrl(ent.sourceUrl || '');
    setEntSourceTitle(ent.sourceTitle || '');
    setEntNotes(ent.notes || '');
    setIntelFeedback(`Editando registro "${ent.name}" (guarda solo datos verificados).`);
  };

  const handleSaveIntelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onSaveLabIntel || !entName.trim() || savingIntel) return;
    setSavingIntel(true);
    setIntelFeedback(null);
    try {
      const res = await onSaveLabIntel({
        id: editingEntityId,
        kind: entKind,
        name: entName.trim(),
        roleOrCategory: entRoleOrCat.trim() || undefined,
        email: entEmail.trim(),
        phone: entPhone.trim(),
        channelName: entChannel.trim() || undefined,
        subscribersCount: entSubs.trim() || undefined,
        website: entWebsite.trim() || undefined,
        socialHandle: entSocial.trim() || undefined,
        sourceUrl: entSourceUrl.trim() || undefined,
        sourceTitle: entSourceTitle.trim() || undefined,
        notes: entNotes.trim() || undefined,
        autoSearchMissing,
      });
      setIntelFeedback(
        res.searchSummary ||
          'Registro guardado en el CRM aislado del laboratorio.'
      );
      resetIntelForm();
    } catch (err) {
      setIntelFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingIntel(false);
    }
  };

  const handleCreateRelationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateLabIntelRelation || !relFromId || !relToId || savingRel) return;
    setSavingRel(true);
    try {
      await onCreateLabIntelRelation({
        fromEntityId: relFromId,
        toEntityId: relToId,
        relationType: relType,
        note: relNote.trim() || undefined,
      });
      setRelNote('');
      setIntelFeedback('Relación guardada y sincronizada en el grafo aislado del laboratorio.');
    } catch (err) {
      setIntelFeedback(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingRel(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden bg-slate-50">
      {/* Sub-navigation bar inside Lab Chat/Memory/CRM */}
      <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            aria-pressed={activeTab === 'chat'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'chat'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Bot className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Chat del Laboratorio ({chatMessages.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('memory')}
            aria-pressed={activeTab === 'memory'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'memory'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Database className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              Memoria Aislada y Roles ({memories.length} mem · {graphNodes.length} nodos)
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('crm')}
            aria-pressed={activeTab === 'crm'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'crm'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <User className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Fuentes, Contactos y Competencia ({intelEntities.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('channels')}
            aria-pressed={activeTab === 'channels'}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              activeTab === 'channels'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Canales entre Agentes y Tácito</span>
          </button>
        </div>

        <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-2.5 py-1">
          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
          <span>100% aislado ({lab.id})</span>
        </div>
      </div>

      {/* TAB 1: Independent Business Chat of this Lab */}
      {activeTab === 'chat' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="px-4 sm:px-6 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <label htmlFor="lab-chat-role" className="text-slate-600 font-medium">
                Rol interlocutor:
              </label>
              <select
                id="lab-chat-role"
                value={chatRoleId}
                onChange={(e) => setChatRoleId(e.target.value)}
                className="px-2.5 py-1 bg-white border border-slate-200 rounded-md text-xs"
              >
                {lab.orgChart.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} · {r.title}
                  </option>
                ))}
              </select>

              <label htmlFor="lab-chat-model" className="text-slate-600 font-medium ml-1">
                Modelo:
              </label>
              <select
                id="lab-chat-model"
                value={chatModel}
                onChange={(e) => {
                  const next = e.target.value as ModelId;
                  setChatModel(next);
                  if (isWebModelId(next)) {
                    const cfg = resolveDefaultWebConfigForModel(next);
                    setChatWebUrl(cfg.url);
                    setChatWebDesc(cfg.description);
                  }
                }}
                className="px-2.5 py-1 bg-white border border-slate-200 rounded-md text-xs"
              >
                <optgroup label="Por API">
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

              {isWebModelId(chatModel) && (
                <>
                  <input
                    type="text"
                    aria-label="URL web para chat del laboratorio"
                    value={chatWebUrl}
                    onChange={(e) => setChatWebUrl(e.target.value)}
                    placeholder="google.com"
                    className="w-36 px-2 py-1 text-xs font-mono bg-white border border-slate-200 rounded-md"
                  />
                  <input
                    type="text"
                    aria-label="Descripción web para chat del laboratorio"
                    value={chatWebDesc}
                    onChange={(e) => setChatWebDesc(e.target.value)}
                    placeholder="ir a la seccion IA"
                    className="w-36 px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                  />
                  <select
                    aria-label="Motor navegador para chat del laboratorio"
                    value={chatWebEngine}
                    onChange={(e) => setChatWebEngine(e.target.value as WebBrowserEngine)}
                    className="px-2 py-1 text-xs bg-white border border-slate-200 rounded-md"
                  >
                    <option value="auto">Auto</option>
                    <option value="chromium">Chromium</option>
                    <option value="firefox">Firefox</option>
                  </select>
                </>
              )}
            </div>

            {onClearLabChat && chatMessages.length > 0 && (
              <button
                type="button"
                onClick={onClearLabChat}
                disabled={isRunningLabChat}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] text-slate-600 hover:text-red-700 bg-white border border-slate-200 rounded-md cursor-pointer"
              >
                <Trash2 className="w-3 h-3" aria-hidden="true" />
                <span>Limpiar chat</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
            {chatMessages.length === 0 && !isRunningLabChat ? (
              <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl p-6 space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Chat independiente de negocio: {lab.brand.name}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Esta conversación tiene su propio historial, memoria y grafo temporal completamente separados de la Consola Agente general. Puedes pedir análisis de mercado, investigación de autores, canales de YouTube, videos o competencia con extracción verificada hacia el CRM del laboratorio.
                </p>
              </div>
            ) : (
              <div className="max-w-3xl mx-auto space-y-4">
                {chatMessages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`rounded-xl p-4 border ${
                      msg.role === 'user'
                        ? 'bg-slate-900 text-white border-slate-800 ml-8'
                        : 'bg-white text-slate-800 border-slate-200 mr-4'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] opacity-75 mb-1.5 font-mono">
                      <span>{msg.role === 'user' ? 'Director Humano' : msg.model || 'Agente Lab'}</span>
                      <span>{new Date(msg.createdAt).toLocaleTimeString('es-ES')}</span>
                    </div>
                    <div className="text-xs leading-relaxed whitespace-pre-wrap">{msg.content}</div>
                    {msg.traces && msg.traces.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 font-mono text-[10px] text-slate-500">
                        {msg.traces.map((tr) => (
                          <div key={tr.id} className="truncate">
                            [{tr.status}] {tr.toolName} {tr.durationMs ? `(${tr.durationMs} ms)` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}

                {isRunningLabChat && (
                  <div className="bg-white border border-blue-200 rounded-xl p-4 space-y-2 mr-4">
                    <div className="flex items-center gap-2 text-xs font-medium text-blue-700">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                      <span>{liveLabChatStatus || 'Procesando en la memoria aislada del laboratorio...'}</span>
                    </div>
                    {liveLabChatTraces.length > 0 && (
                      <div className="space-y-1 font-mono text-[10px] text-slate-600">
                        {liveLabChatTraces.map((tr) => (
                          <div key={tr.id} className="truncate">
                            [{tr.status}] {tr.toolName}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {chatError && (
              <div className="max-w-3xl mx-auto p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                {chatError}
              </div>
            )}
          </div>

          <form
            onSubmit={handleSendChatSubmit}
            className="px-4 sm:px-6 py-3 bg-white border-t border-slate-200 shrink-0"
          >
            <div className="max-w-3xl mx-auto flex items-center gap-2">
              <input
                type="text"
                aria-label="Mensaje para el chat del laboratorio"
                value={chatPrompt}
                onChange={(e) => setChatPrompt(e.target.value)}
                disabled={isRunningLabChat}
                placeholder="Investiga competencia, extrae contactos públicos de fuentes/videos o consulta la lógica de negocio del laboratorio..."
                className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              />
              <button
                type="submit"
                disabled={isRunningLabChat || !chatPrompt.trim()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Enviar</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: Isolated Lab Memory, Temporal Graph & Per-Role Accumulated Tool Mastery */}
      {activeTab === 'memory' && (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Isolated KV Memories */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Memoria aislada del laboratorio ({memories.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Persistida exclusivamente para {lab.brand.name}. No se mezcla con Consola Agente.
                  </p>
                </div>
                <input
                  type="text"
                  aria-label="Filtrar memorias del laboratorio"
                  value={memQuery}
                  onChange={(e) => setMemQuery(e.target.value)}
                  placeholder="Filtrar..."
                  className="px-2.5 py-1 text-xs bg-slate-50 border border-slate-200 rounded-md w-36"
                />
              </div>

              {onSaveLabMemory && (
                <form
                  onSubmit={handleSaveMemorySubmit}
                  className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      aria-label="Clave de memoria aislada"
                      value={memKey}
                      onChange={(e) => setMemKey(e.target.value)}
                      placeholder="Clave (ej. posicionamiento_q3)"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <input
                      type="text"
                      aria-label="Categoría"
                      value={memCategory}
                      onChange={(e) => setMemCategory(e.target.value)}
                      placeholder="Categoría (negocio/estrategia)"
                      className="px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                  </div>
                  <textarea
                    rows={2}
                    aria-label="Contenido de memoria aislada"
                    value={memContent}
                    onChange={(e) => setMemContent(e.target.value)}
                    placeholder="Hecho o regla de negocio propia de este laboratorio..."
                    className="w-full px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                  />
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      aria-label="Etiquetas separadas por coma"
                      value={memTags}
                      onChange={(e) => setMemTags(e.target.value)}
                      placeholder="etiquetas, separadas, por, coma"
                      className="flex-1 px-2.5 py-1.5 bg-white border border-slate-200 rounded"
                    />
                    <button
                      type="submit"
                      disabled={savingMem || !memKey.trim() || !memContent.trim()}
                      className="px-3 py-1.5 font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                    >
                      {savingMem ? 'Guardando...' : 'Guardar en Lab'}
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-2 max-h-80 overflow-y-auto">
                {filteredMemories.length === 0 ? (
                  <p className="text-xs text-slate-500">Sin entradas de memoria en este laboratorio todavía.</p>
                ) : (
                  filteredMemories.map((m) => (
                    <article
                      key={m.id}
                      className="p-3 border border-slate-200 rounded-lg space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900">{m.key}</span>
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-mono text-slate-500">{m.category}</span>
                          {onDeleteLabMemory && (
                            <button
                              type="button"
                              onClick={() => onDeleteLabMemory(m.id)}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                              aria-label={`Eliminar ${m.key}`}
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                      <p className="text-slate-700 leading-relaxed">{m.content}</p>
                    </article>
                  ))
                )}
              </div>
            </section>

            {/* Isolated Temporal Graph */}
            <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Grafo temporal aislado del laboratorio ({graphNodes.length} nodos · {isolatedState?.graph?.edges.length || 0} enlaces)
                </h3>
                <p className="text-xs text-slate-500">
                  Conocimiento acumulado solo dentro de este laboratorio (aprendizajes, relaciones CRM y decisiones).
                </p>
              </div>
              <div className="space-y-2 max-h-[420px] overflow-y-auto">
                {graphNodes.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Ejecuta tareas, graba conocimiento tácito o agrega contactos al CRM para poblar el grafo de este laboratorio.
                  </p>
                ) : (
                  graphNodes.slice(0, 30).map((n) => (
                    <div
                      key={n.id}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="font-semibold text-slate-900 truncate">{n.label || n.key}</span>
                        <span className="text-slate-500 shrink-0">{n.kind} · v{n.version}</span>
                      </div>
                      <div className="text-slate-600 leading-snug">{n.summary}</div>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Accumulated Tool Mastery per Role */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center gap-2">
              <Wrench className="w-4 h-4 text-blue-600" aria-hidden="true" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Dominio acumulado de herramientas por rol ({roleExpertise.length} puestos)
                </h3>
                <p className="text-xs text-slate-500">
                  Cada rol aprende y acumula maestría real sobre las herramientas usadas con éxito a lo largo del tiempo.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {roleExpertise.map((re) => (
                <article
                  key={re.roleId}
                  className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 truncate">
                        {re.roleName} · {re.roleTitle}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {re.employmentKind === 'temporal' ? 'Temporal' : 'Base'} · Nivel {re.experienceLevel} ({re.xp} XP)
                      </div>
                    </div>
                  </div>

                  {re.knownTools.length === 0 ? (
                    <p className="text-[11px] text-slate-500">
                      Aún sin herramientas registradas en ejecución.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {re.knownTools.slice(0, 6).map((t) => (
                        <div
                          key={t.name}
                          className="flex items-center justify-between gap-2 text-[11px] bg-white border border-slate-200 rounded px-2 py-1"
                        >
                          <span className="font-mono font-medium text-slate-800 truncate">
                            {t.name}
                          </span>
                          <span className="font-mono text-emerald-700 shrink-0 tabular-nums">
                            {t.masteryCount} usos · {Math.round(t.successRate * 100)}% ok
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: Verified CRM / Sources, Authors, Creators, Channels & Competitors */}
      {activeTab === 'crm' && (
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
            {/* Left: Entities & Relationships List */}
            <div className="xl:col-span-7 space-y-5">
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Base verificada de personas, fuentes, canales y competencia ({intelEntities.length})
                    </h3>
                    <p className="text-xs text-slate-500">
                      Solo guarda correos, teléfonos y suscriptores verificados en fuentes reales o editados manualmente (nunca alucinados).
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {INTEL_KINDS.map((k) => (
                    <button
                      key={k.id}
                      type="button"
                      onClick={() => setIntelFilter(k.id)}
                      aria-pressed={intelFilter === k.id}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded border cursor-pointer ${
                        intelFilter === k.id
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {k.label}
                    </button>
                  ))}
                </div>

                {filteredEntities.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    No hay registros en esta categoría todavía. Agrega uno manualmente o investiga fuentes desde el Chat del Laboratorio.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {filteredEntities.map((ent) => {
                      const missingContact = !ent.email || !ent.phone;
                      return (
                        <article
                          key={ent.id}
                          className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-2 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono uppercase text-[10px] font-semibold text-blue-700">
                                  {ent.kind}
                                </span>
                                <span className="font-semibold text-slate-900">{ent.name}</span>
                                {ent.roleOrCategory && (
                                  <span className="text-slate-500">· {ent.roleOrCategory}</span>
                                )}
                              </div>
                              {ent.channelName && (
                                <div className="text-[11px] text-slate-700 mt-0.5">
                                  Canal: <strong>{ent.channelName}</strong>
                                  {ent.subscribersCount ? ` · ${ent.subscribersCount} subs` : ''}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => loadEntityForEdit(ent)}
                                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-slate-700 bg-white border border-slate-200 rounded hover:bg-slate-100 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" aria-hidden="true" />
                                <span>Editar</span>
                              </button>
                              {onDeleteLabIntel && (
                                <button
                                  type="button"
                                  onClick={() => onDeleteLabIntel(ent.id)}
                                  aria-label={`Eliminar ${ent.name}`}
                                  className="p-1 text-slate-400 hover:text-red-600 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[11px] font-mono">
                            <div className="flex items-center gap-1.5 text-slate-700">
                              <Mail className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span>{ent.email || 'Email no hallado públicamente'}</span>
                            </div>
                            <div className="flex items-center gap-1.5 text-slate-700">
                              <Phone className="w-3 h-3 text-slate-400 shrink-0" aria-hidden="true" />
                              <span>{ent.phone || 'Teléfono no hallado'}</span>
                            </div>
                          </div>

                          {(ent.website || ent.sourceUrl || ent.socialHandle) && (
                            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                              {ent.socialHandle && <span className="font-mono">{ent.socialHandle}</span>}
                              {ent.sourceUrl && (
                                <a
                                  href={ent.sourceUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                                >
                                  <span>{ent.sourceTitle || 'Fuente original'}</span>
                                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                                </a>
                              )}
                            </div>
                          )}

                          {missingContact && (
                            <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>
                                Faltan datos de contacto público; puedes editarlos manualmente o buscar vía web.
                              </span>
                            </div>
                          )}

                          {ent.notes && (
                            <p className="text-[11px] text-slate-600 leading-snug">{ent.notes}</p>
                          )}
                        </article>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Relationships list + composer */}
              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Link2 className="w-4 h-4 text-blue-600" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Relaciones registradas ({intelRelations.length})
                  </h3>
                </div>

                {onCreateLabIntelRelation && intelEntities.length >= 2 && (
                  <form
                    onSubmit={handleCreateRelationSubmit}
                    className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs bg-slate-50 border border-slate-200 p-3 rounded-lg"
                  >
                    <select
                      aria-label="Entidad origen"
                      value={relFromId}
                      onChange={(e) => setRelFromId(e.target.value)}
                      className="px-2 py-1.5 bg-white border border-slate-200 rounded"
                    >
                      <option value="">Origen...</option>
                      {intelEntities.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Tipo de relación"
                      value={relType}
                      onChange={(e) => setRelType(e.target.value as LabIntelRelationType)}
                      className="px-2 py-1.5 bg-white border border-slate-200 rounded font-mono"
                    >
                      {RELATION_TYPES.map((rt) => (
                        <option key={rt.id} value={rt.id}>
                          {rt.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="Entidad destino"
                      value={relToId}
                      onChange={(e) => setRelToId(e.target.value)}
                      className="px-2 py-1.5 bg-white border border-slate-200 rounded"
                    >
                      <option value="">Destino...</option>
                      {intelEntities.map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="submit"
                      disabled={savingRel || !relFromId || !relToId}
                      className="px-3 py-1.5 font-medium text-white bg-slate-900 rounded hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                    >
                      Vincular
                    </button>
                  </form>
                )}

                <div className="space-y-1.5 text-xs">
                  {intelRelations.length === 0 ? (
                    <p className="text-slate-500">Sin relaciones explícitas entre entidades aún.</p>
                  ) : (
                    intelRelations.map((r) => (
                      <div
                        key={r.id}
                        className="flex flex-wrap items-center gap-2 p-2 bg-slate-50 border border-slate-200 rounded font-mono text-[11px]"
                      >
                        <span className="font-semibold text-slate-900">
                          {entityNameMap.get(r.fromEntityId) || r.fromEntityId}
                        </span>
                        <span className="text-blue-700">[{r.relationType}]→</span>
                        <span className="font-semibold text-slate-900">
                          {entityNameMap.get(r.toEntityId) || r.toEntityId}
                        </span>
                        {r.note && <span className="text-slate-500 font-sans">· {r.note}</span>}
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>

            {/* Right: Manual Add / Edit + Extra Web Enrichment Form */}
            <aside className="xl:col-span-5">
              {onSaveLabIntel && (
                <form
                  onSubmit={handleSaveIntelSubmit}
                  className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs sticky top-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {editingEntityId
                        ? 'Editar contacto / fuente verificada'
                        : 'Agregar contacto, creador o competidor'}
                    </h3>
                    {editingEntityId && (
                      <button
                        type="button"
                        onClick={resetIntelForm}
                        className="text-[11px] text-blue-600 hover:underline cursor-pointer"
                      >
                        Nuevo registro
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="crm-kind" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Tipo
                      </label>
                      <select
                        id="crm-kind"
                        value={entKind}
                        onChange={(e) => setEntKind(e.target.value as LabIntelEntityKind)}
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                      >
                        {INTEL_KINDS.filter((k) => k.id !== 'all').map((k) => (
                          <option key={k.id} value={k.id}>
                            {k.label}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="crm-name" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Nombre completo / Marca
                      </label>
                      <input
                        id="crm-name"
                        type="text"
                        value={entName}
                        onChange={(e) => setEntName(e.target.value)}
                        placeholder="Ej. Veritasium Español / Dra. Ana..."
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="crm-email" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Correo verificado
                      </label>
                      <input
                        id="crm-email"
                        type="email"
                        value={entEmail}
                        onChange={(e) => setEntEmail(e.target.value)}
                        placeholder="contacto@dominio.com"
                        className="w-full px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label htmlFor="crm-phone" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Teléfono verificado
                      </label>
                      <input
                        id="crm-phone"
                        type="text"
                        value={entPhone}
                        onChange={(e) => setEntPhone(e.target.value)}
                        placeholder="+34 600 000 000"
                        className="w-full px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="crm-channel" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Canal (video/YouTube)
                      </label>
                      <input
                        id="crm-channel"
                        type="text"
                        value={entChannel}
                        onChange={(e) => setEntChannel(e.target.value)}
                        placeholder="Nombre del canal"
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label htmlFor="crm-subs" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Suscriptores
                      </label>
                      <input
                        id="crm-subs"
                        type="text"
                        value={entSubs}
                        onChange={(e) => setEntSubs(e.target.value)}
                        placeholder="Ej. 1.2M"
                        className="w-full px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="crm-role" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Rol / Nicho
                      </label>
                      <input
                        id="crm-role"
                        type="text"
                        value={entRoleOrCat}
                        onChange={(e) => setEntRoleOrCat(e.target.value)}
                        placeholder="Autor / Competidor IA 3D"
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label htmlFor="crm-social" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Handle / Red social
                      </label>
                      <input
                        id="crm-social"
                        type="text"
                        value={entSocial}
                        onChange={(e) => setEntSocial(e.target.value)}
                        placeholder="@usuario"
                        className="w-full px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <div>
                      <label htmlFor="crm-source-url" className="block text-[11px] font-medium text-slate-600 mb-1">
                        URL artículo / video / web
                      </label>
                      <input
                        id="crm-source-url"
                        type="text"
                        value={entSourceUrl}
                        onChange={(e) => setEntSourceUrl(e.target.value)}
                        placeholder="https://..."
                        className="w-full px-2.5 py-1.5 font-mono bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                    <div>
                      <label htmlFor="crm-source-title" className="block text-[11px] font-medium text-slate-600 mb-1">
                        Título de la fuente
                      </label>
                      <input
                        id="crm-source-title"
                        type="text"
                        value={entSourceTitle}
                        onChange={(e) => setEntSourceTitle(e.target.value)}
                        placeholder="Artículo / Video / Sitio"
                        className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                      />
                    </div>
                  </div>

                  <textarea
                    rows={2}
                    aria-label="Notas verificadas"
                    value={entNotes}
                    onChange={(e) => setEntNotes(e.target.value)}
                    placeholder="Notas verificadas sobre este contacto, artículo o competidor..."
                    className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-md"
                  />

                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoSearchMissing}
                      onChange={(e) => setAutoSearchMissing(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <Search className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                    <span>Si falta correo o teléfono, hacer búsqueda web extra (solo datos reales)</span>
                  </label>

                  <button
                    type="submit"
                    disabled={savingIntel || !entName.trim()}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {savingIntel
                        ? 'Verificando y guardando...'
                        : editingEntityId
                          ? 'Actualizar registro verificado'
                          : 'Guardar registro verificado'}
                    </span>
                  </button>

                  {intelFeedback && (
                    <div className="p-2.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-700">
                      {intelFeedback}
                    </div>
                  )}
                </form>
              )}
            </aside>
          </div>
        </div>
      )}

      {/* TAB 4: Existing Agent Channels & Tacit Ledger */}
      {activeTab === 'channels' && <>{children}</>}
    </div>
  );
}

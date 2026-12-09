import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cpu,
  Database,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  Mic,
  PlayCircle,
  Plug,
  Send,
  Settings2,
  Square,
  Terminal,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  appendTranscriptToPrompt,
  normalizeAudioMimeType,
} from '../lib/agentUtils';
import {
  WEB_MODEL_PRESETS,
  isLocalModelId,
  isWebModelId,
  resolveDefaultWebConfigForModel,
} from '../lib/labEngine';
import type {
  ChatEmbedMediaItem,
  ChatSession,
  ModelId,
  ToolExecutionTrace,
  WebBrowserEngine,
  WebLlmConfig,
} from '../types';
import { WorkspaceMediaPreview } from './WorkspaceMediaPreview';

interface HostSystemInfo {
  appName: string;
  appFramework: string;
  projectRoot: string;
  platform: string;
  arch: string;
  cpuCount: number;
  freeMemMb: number;
  totalMemMb: number;
  availableBinaries: string[];
  ytCookiesConfigured: boolean;
  workspaceFilesCount: number;
}

interface WebCookiesStatus {
  configured: boolean;
  count: number;
  domains: string[];
}

interface ChatWorkspaceProps {
  session: ChatSession;
  isRunning: boolean;
  liveStatus: string;
  liveTraces: ToolExecutionTrace[];
  onSendPrompt: (prompt: string) => void;
  onUpdateModel: (model: ModelId) => void;
  onUpdateWebLlmConfig?: (config: WebLlmConfig) => void;
  onUpdateSystemInstruction: (instruction: string) => void;
}

const STARTER_PROMPTS = [
  {
    title: 'Probar enlace de Google Drive (MCP + Bash + ffmpeg + Memoria)',
    prompt:
      'Descarga e inspecciona drive.google.com/file/d/1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV/view?usp=drive_link usando MCP (fetch_google_drive_file), descomprímelo en ./workspace/handoff con bash, lee README_PARA_CLAUDE.md y MEMORIA_PARA_CLAUDE.md, extrae una hoja de contactos de Video_Final.mp4 con ffmpeg, inspecciónala con inspect_workspace_image y guarda los puntos clave en memoria.',
  },
  {
    title: 'Diagnóstico del entorno y herramientas CLI',
    prompt:
      'Invoca la herramienta MCP system_diagnostics y ejecuta un comando bash para comprobar las versiones instaladas, el espacio en disco y los archivos actuales en workspace. Guarda un resumen en memoria.',
  },
  {
    title: 'Crear y ejecutar un script Python en Bash',
    prompt:
      'Crea un archivo analysis.py en workspace que genere un pequeño reporte JSON con estadísticas de prueba, ejecútalo con python3 en bash y guarda la ruta del reporte en memoria.',
  },
];

function TraceCategoryIcon({ category }: { category: ToolExecutionTrace['category'] }) {
  if (category === 'bash') return <Terminal className="w-4 h-4 text-slate-600" aria-hidden="true" />;
  if (category === 'memory') return <Database className="w-4 h-4 text-slate-600" aria-hidden="true" />;
  if (category === 'mcp') return <Plug className="w-4 h-4 text-slate-600" aria-hidden="true" />;
  return <FolderOpen className="w-4 h-4 text-slate-600" aria-hidden="true" />;
}

function TraceCategoryLabel(category: ToolExecutionTrace['category']): string {
  if (category === 'bash') return 'Bash Shell';
  if (category === 'memory') return 'Memoria';
  if (category === 'mcp') return 'MCP';
  return 'Workspace';
}

function ToolTraceRow({
  trace,
  onRequestHotFix,
}: {
  trace: ToolExecutionTrace;
  onRequestHotFix?: (mediaPath: string, diagnosis: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full px-3 py-2 flex items-center justify-between gap-3 text-left text-xs hover:bg-slate-50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
          )}
          <TraceCategoryIcon category={trace.category} />
          <span className="font-mono font-medium text-slate-900 truncate">{trace.toolName}</span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="text-slate-500 whitespace-nowrap">{TraceCategoryLabel(trace.category)}</span>
        </div>

        <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
          {trace.durationMs !== undefined && (
            <span className="text-slate-500">{trace.durationMs} ms</span>
          )}
          {trace.status === 'running' && (
            <span className="inline-flex items-center gap-1 text-blue-700 font-sans font-medium">
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>Ejecutando</span>
            </span>
          )}
          {trace.status === 'completed' && (
            <span className="inline-flex items-center gap-1 text-emerald-700 font-sans font-medium">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Completado</span>
            </span>
          )}
          {trace.status === 'error' && (
            <span className="inline-flex items-center gap-1 text-red-700 font-sans font-medium">
              <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Error</span>
            </span>
          )}
        </div>
      </button>

      {trace.toolName !== 'present_media_in_chat' &&
        trace.mediaPaths &&
        trace.mediaPaths.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 p-3 space-y-1.5 text-xs">
            <div className="font-medium text-slate-600">Vista previa en traza</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {trace.mediaPaths.map((mp) => (
                <WorkspaceMediaPreview
                  key={mp}
                  path={mp}
                  onRequestHotFix={onRequestHotFix}
                />
              ))}
            </div>
          </div>
        )}

      {trace.toolName === 'present_media_in_chat' &&
        trace.embedItems &&
        trace.embedItems.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-600 flex items-center gap-2">
            <PlayCircle className="w-3.5 h-3.5 text-blue-600 shrink-0" aria-hidden="true" />
            <span className="truncate">
              Presentado en chat: {trace.embedItems.map((i) => i.title).join(', ')}
            </span>
          </div>
        )}

      {expanded && (
        <div className="border-t border-slate-200 bg-slate-50 p-3 space-y-2.5 text-xs">
          <div>
            <div className="font-medium text-slate-600 mb-1">Argumentos</div>
            <pre className="p-2.5 rounded-md bg-white border border-slate-200 text-slate-800 overflow-x-auto whitespace-pre-wrap break-all">
              {JSON.stringify(trace.args, null, 2)}
            </pre>
          </div>
          {trace.output && (
            <div>
              <div className="font-medium text-slate-600 mb-1">Salida</div>
              <pre className="p-2.5 rounded-md bg-slate-900 text-slate-100 overflow-x-auto max-h-72 overflow-y-auto whitespace-pre-wrap break-words">
                {trace.output}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function collectChatPresentationMedia(traces?: ToolExecutionTrace[]): ChatEmbedMediaItem[] {
  if (!traces || traces.length === 0) return [];
  const items: ChatEmbedMediaItem[] = [];
  const seen = new Set<string>();

  for (const trace of traces) {
    if (trace.status !== 'completed') continue;
    if (trace.embedItems && trace.embedItems.length > 0) {
      for (const item of trace.embedItems) {
        const key =
          item.kind === 'youtube'
            ? `yt:${item.youtubeId || item.youtubeUrl}`
            : `ws:${item.path}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push(item);
        }
      }
    }
    if (trace.mediaPaths && trace.mediaPaths.length > 0) {
      for (const mp of trace.mediaPaths) {
        const key = `ws:${mp}`;
        if (!seen.has(key)) {
          seen.add(key);
          items.push({
            kind: 'workspace',
            title: mp.split('/').pop() || mp,
            path: mp,
          });
        }
      }
    }
  }
  return items;
}

function ChatMediaPresentationBlock({
  items,
  onRequestHotFix,
}: {
  items: ChatEmbedMediaItem[];
  onRequestHotFix?: (mediaPath: string, diagnosis: string) => void;
}) {
  if (items.length === 0) return null;

  return (
    <div className="space-y-3">
      {items.map((item, idx) => {
        if (item.kind === 'youtube' && item.youtubeId) {
          const embedSrc =
            item.embedUrl || `https://www.youtube.com/embed/${item.youtubeId}`;
          const watchHref =
            item.youtubeUrl || `https://www.youtube.com/watch?v=${item.youtubeId}`;
          return (
            <div
              key={`yt-${item.youtubeId}-${idx}`}
              className="rounded-lg border border-slate-200 bg-white overflow-hidden"
            >
              <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <PlayCircle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                  <span className="font-semibold text-slate-900 truncate">{item.title}</span>
                  {item.channelName && (
                    <span className="text-slate-500 truncate hidden sm:inline">
                      · {item.channelName}
                    </span>
                  )}
                </div>
                <a
                  href={watchHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-600 hover:text-blue-700 font-medium whitespace-nowrap shrink-0"
                >
                  <span>Abrir en YouTube</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
              <div className="p-3 bg-slate-950">
                <div className="aspect-video w-full">
                  <iframe
                    src={`${embedSrc}?rel=0`}
                    title={item.title}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    className="w-full h-full rounded border-0"
                  />
                </div>
              </div>
              {item.note && (
                <div className="px-3.5 py-2 border-t border-slate-200 text-xs text-slate-600 bg-white">
                  {item.note}
                </div>
              )}
            </div>
          );
        }

        if (item.kind === 'workspace' && item.path) {
          return (
            <div
              key={`ws-${item.path}-${idx}`}
              className="rounded-lg border border-slate-200 bg-white overflow-hidden"
            >
              <div className="px-3.5 py-2 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <PlayCircle className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                  <span className="font-mono font-medium text-slate-900 truncate">
                    {item.path}
                  </span>
                </div>
                <a
                  href={`/api/workspace/raw?path=${encodeURIComponent(item.path)}`}
                  download
                  className="text-blue-600 hover:text-blue-700 font-medium whitespace-nowrap shrink-0"
                >
                  Descargar
                </a>
              </div>
              <div className="p-3">
                <WorkspaceMediaPreview
                  path={item.path}
                  onRequestHotFix={onRequestHotFix}
                />
              </div>
              {item.note && (
                <div className="px-3.5 py-2 border-t border-slate-200 text-xs text-slate-600">
                  {item.note}
                </div>
              )}
            </div>
          );
        }

        return null;
      })}
    </div>
  );
}

export function ChatWorkspace({
  session,
  isRunning,
  liveStatus,
  liveTraces,
  onSendPrompt,
  onUpdateModel,
  onUpdateWebLlmConfig,
  onUpdateSystemInstruction,
}: ChatWorkspaceProps) {
  const [promptInput, setPromptInput] = useState('');
  const [showSystemDrawer, setShowSystemDrawer] = useState(false);
  const [hostInfo, setHostInfo] = useState<HostSystemInfo | null>(null);
  const [cookiesInput, setCookiesInput] = useState('');
  const [cookiesStatusMsg, setCookiesStatusMsg] = useState('');
  const [savingCookies, setSavingCookies] = useState(false);
  const [webCookiesStatus, setWebCookiesStatus] = useState<WebCookiesStatus | null>(null);
  const [webCookiesInput, setWebCookiesInput] = useState('');
  const [webCookiesMsg, setWebCookiesMsg] = useState('');
  const [savingWebCookies, setSavingWebCookies] = useState(false);
  const [browserAvailability, setBrowserAvailability] = useState<{
    chromium: { available: boolean; executablePath?: string; source?: string };
    firefox: { available: boolean; executablePath?: string; source?: string };
  } | null>(null);
  const [installingFirefox, setInstallingFirefox] = useState(false);
  const [firefoxInstallMsg, setFirefoxInstallMsg] = useState('');

  const initialWebCfg = resolveDefaultWebConfigForModel(session.model, session.webLlmConfig);
  const [webUrlDraft, setWebUrlDraft] = useState(initialWebCfg.url);
  const [webDescDraft, setWebDescDraft] = useState(initialWebCfg.description);
  const [webGovDraft, setWebGovDraft] = useState(initialWebCfg.computerGovernance !== false);
  const [browserEngineDraft, setBrowserEngineDraft] = useState<WebBrowserEngine>(
    initialWebCfg.browserEngine || 'auto'
  );

  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [voiceError, setVoiceError] = useState('');

  const bottomRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    const resolved = resolveDefaultWebConfigForModel(session.model, session.webLlmConfig);
    setWebUrlDraft(resolved.url);
    setWebDescDraft(resolved.description);
    setWebGovDraft(resolved.computerGovernance !== false);
    setBrowserEngineDraft(resolved.browserEngine || 'auto');
  }, [
    session.id,
    session.model,
    session.webLlmConfig?.url,
    session.webLlmConfig?.description,
    session.webLlmConfig?.computerGovernance,
    session.webLlmConfig?.browserEngine,
  ]);

  const commitWebConfig = (override?: Partial<WebLlmConfig>) => {
    if (!onUpdateWebLlmConfig) return;
    const nextUrl = (override?.url ?? webUrlDraft).trim() || 'https://www.google.com';
    const nextDesc = (override?.description ?? webDescDraft).trim() || 'ir a la seccion IA';
    const nextGov = override?.computerGovernance ?? webGovDraft;
    const nextEngine = override?.browserEngine ?? browserEngineDraft;
    onUpdateWebLlmConfig({
      url: nextUrl,
      description: nextDesc,
      presetId: override?.presetId || session.model,
      computerGovernance: nextGov,
      browserEngine: nextEngine,
    });
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [session.messages.length, liveTraces.length, isRunning]);

  useEffect(() => {
    if (!showSystemDrawer) return;
    fetch('/api/system/host')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.host) setHostInfo(data.host as HostSystemInfo);
      })
      .catch(() => {});
    fetch('/api/system/web-cookies')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && typeof data.configured === 'boolean') {
          setWebCookiesStatus(data as WebCookiesStatus);
        }
      })
      .catch(() => {});
    fetch('/api/system/web-browsers')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.browsers) setBrowserAvailability(data.browsers);
      })
      .catch(() => {});
  }, [showSystemDrawer]);

  const handleInstallFirefox = async () => {
    if (installingFirefox) return;
    setInstallingFirefox(true);
    setFirefoxInstallMsg('');
    try {
      const resp = await fetch('/api/system/web-browsers/install-firefox', { method: 'POST' });
      const data = await resp.json();
      if (data?.browsers) setBrowserAvailability(data.browsers);
      setFirefoxInstallMsg(data?.message || (data?.ok ? 'Firefox instalado.' : 'No se pudo instalar Firefox.'));
    } catch (err) {
      setFirefoxInstallMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setInstallingFirefox(false);
    }
  };

  const handleSaveCookies = async () => {
    if (!cookiesInput.trim() || savingCookies) return;
    setSavingCookies(true);
    setCookiesStatusMsg('');
    try {
      const resp = await fetch('/api/system/yt-cookies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookiesText: cookiesInput }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      if (data.host) setHostInfo(data.host as HostSystemInfo);
      setCookiesInput('');
      setCookiesStatusMsg('Cookies guardadas para yt-dlp.');
    } catch (err) {
      setCookiesStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCookies(false);
    }
  };

  const handleClearCookies = async () => {
    setSavingCookies(true);
    setCookiesStatusMsg('');
    try {
      const resp = await fetch('/api/system/yt-cookies', { method: 'DELETE' });
      const data = await resp.json();
      if (data.host) setHostInfo(data.host as HostSystemInfo);
      setCookiesStatusMsg('Cookies eliminadas.');
    } catch (err) {
      setCookiesStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingCookies(false);
    }
  };

  const handleSaveWebCookies = async () => {
    if (!webCookiesInput.trim() || savingWebCookies) return;
    setSavingWebCookies(true);
    setWebCookiesMsg('');
    try {
      const resp = await fetch('/api/system/web-cookies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookiesText: webCookiesInput }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      setWebCookiesStatus({
        configured: true,
        count: Number(data.count || 0),
        domains: Array.isArray(data.domains) ? data.domains : [],
      });
      setWebCookiesInput('');
      setWebCookiesMsg(`Cookies web guardadas (${data.count || 0}).`);
    } catch (err) {
      setWebCookiesMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingWebCookies(false);
    }
  };

  const handleClearWebCookies = async () => {
    setSavingWebCookies(true);
    setWebCookiesMsg('');
    try {
      const resp = await fetch('/api/system/web-cookies', { method: 'DELETE' });
      const data = await resp.json();
      setWebCookiesStatus({
        configured: Boolean(data.configured),
        count: Number(data.count || 0),
        domains: Array.isArray(data.domains) ? data.domains : [],
      });
      setWebCookiesMsg('Cookies web eliminadas.');
    } catch (err) {
      setWebCookiesMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingWebCookies(false);
    }
  };

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const stopRecordingTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleToggleVoice = async () => {
    if (isTranscribing || isRunning) return;

    if (isRecording) {
      stopRecordingTimer();
      setIsRecording(false);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      return;
    }

    setVoiceError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceError('Este navegador no soporta captura de audio por micrófono.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      audioChunksRef.current = [];

      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      const chosenMime =
        candidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';

      const recorder = chosenMime
        ? new MediaRecorder(stream, { mimeType: chosenMime })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = async () => {
        stopRecordingTimer();
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        const chunks = audioChunksRef.current;
        audioChunksRef.current = [];
        if (chunks.length === 0) return;

        const rawMime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(chunks, { type: rawMime });
        if (blob.size < 256) return;

        setIsTranscribing(true);
        try {
          const dataBase64 = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
              const res = typeof reader.result === 'string' ? reader.result : '';
              const idx = res.indexOf(',');
              resolve(idx >= 0 ? res.slice(idx + 1) : res);
            };
            reader.onerror = () => reject(new Error('No se pudo leer el audio grabado.'));
            reader.readAsDataURL(blob);
          });

          const resp = await fetch('/api/audio/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mimeType: normalizeAudioMimeType(rawMime),
              dataBase64,
            }),
          });
          const data = await resp.json();
          if (!resp.ok) {
            throw new Error(data.error || `Error HTTP ${resp.status}`);
          }
          if (typeof data.text === 'string' && data.text.trim()) {
            setPromptInput((prev) => appendTranscriptToPrompt(prev, data.text));
            textareaRef.current?.focus();
          } else {
            setVoiceError('No se detectó voz clara en el audio grabado.');
          }
        } catch (err) {
          setVoiceError(
            err instanceof Error ? err.message : 'Error al transcribir el audio con Gemini.'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      recorder.start(250);
      setRecordingSeconds(0);
      setIsRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((s) => s + 1);
      }, 1000);
    } catch (err) {
      stopRecordingTimer();
      setIsRecording(false);
      setVoiceError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Permiso de micrófono denegado en el navegador.'
          : 'No se pudo acceder al micrófono.'
      );
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || isRunning) return;
    if (isWebModelId(session.model)) {
      commitWebConfig();
    }
    onSendPrompt(promptInput.trim());
    setPromptInput('');
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (promptInput.trim() && !isRunning) {
        if (isWebModelId(session.model)) {
          commitWebConfig();
        }
        onSendPrompt(promptInput.trim());
        setPromptInput('');
      }
    }
  };

  const handleRequestHotFix = (mediaPath: string, diagnosis: string) => {
    if (isRunning) return;
    onSendPrompt(
      `Detecté un error en la vista previa del archivo "${mediaPath}": ${diagnosis}. ` +
        `Diagnósticalo y corrígelo en caliente: 1) si el archivo en ./workspace está vacío, corrupto o con códec incompatible, repáralo con repair_workspace_video o vuelve a descargarlo con mcp__drive_sys_mcp__download_media_url; ` +
        `2) si el fallo está en el código de la app (reproductor, MIME o streaming), usa app_list_source, app_read_source y app_patch_source para parchearlo en caliente e informa el resultado real.`
    );
  };

  const recMinutes = Math.floor(recordingSeconds / 60);
  const recSecs = String(recordingSeconds % 60).padStart(2, '0');
  const activeExecutionMode: 'api' | 'local' | 'web' = isWebModelId(session.model)
    ? 'web'
    : isLocalModelId(session.model)
      ? 'local'
      : 'api';

  return (
    <div className="flex-1 flex flex-col h-full min-w-0 bg-slate-50">
      {/* Sub-header toolbar */}
      <div className="px-4 md:px-6 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0 max-w-full">
          <h1 className="text-sm font-semibold text-slate-900 truncate">{session.title}</h1>
          <span className="text-slate-300 shrink-0" aria-hidden="true">·</span>
          <span className="text-xs text-slate-500 tabular-nums whitespace-nowrap shrink-0">
            {session.messages.length} mensajes
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 min-w-0 max-w-full">
          <div
            role="group"
            aria-label="Modo de ejecución del modelo"
            className="inline-flex items-center bg-slate-100 p-0.5 rounded-md border border-slate-200 text-xs shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                if (activeExecutionMode !== 'api') {
                  onUpdateModel('gemini-4-hydrogen');
                }
              }}
              aria-pressed={activeExecutionMode === 'api'}
              className={`px-2 py-1 rounded font-medium transition-colors cursor-pointer ${
                activeExecutionMode === 'api'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              API
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeExecutionMode !== 'local') {
                  onUpdateModel('local-qwen3.5-2b-heretic');
                }
              }}
              aria-pressed={activeExecutionMode === 'local'}
              className={`px-2 py-1 rounded font-medium transition-colors cursor-pointer ${
                activeExecutionMode === 'local'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Local
            </button>
            <button
              type="button"
              onClick={() => {
                if (activeExecutionMode !== 'web') {
                  onUpdateModel('web-google-ia');
                }
              }}
              aria-pressed={activeExecutionMode === 'web'}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded font-medium transition-colors cursor-pointer ${
                activeExecutionMode === 'web'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Globe className="w-3 h-3" aria-hidden="true" />
              <span>Vía Web</span>
            </button>
          </div>

          <label htmlFor="model-select" className="text-xs font-medium text-slate-600 shrink-0">
            Modelo
          </label>
          <select
            id="model-select"
            value={session.model}
            onChange={(e) => onUpdateModel(e.target.value as ModelId)}
            className="min-w-0 max-w-full flex-1 sm:flex-initial text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-md px-2.5 py-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <optgroup label="Modelos Locales">
              <option value="local-qwen3.5-2b-heretic">Qwen 3.5 2B Heretic (Local)</option>
              <option value="local-qwen2.5-1.5b">Qwen 2.5 1.5B (Local)</option>
            </optgroup>
            <optgroup label="Modelos por API">
              <option value="gemini-4-hydrogen">Gemini 4 Hydrogen (IA Studio)</option>
              <option value="gemini-3.1-flash-lite">Gemini 3.1 Flash Lite (IA Studio)</option>
            </optgroup>
            <optgroup label="Vía Web (Navegador + Gobernanza PC)">
              {WEB_MODEL_PRESETS.map((preset) => (
                <option key={preset.value} value={preset.value}>
                  {preset.label}
                </option>
              ))}
            </optgroup>
          </select>

          <button
            type="button"
            onClick={() => setShowSystemDrawer((v) => !v)}
            aria-expanded={showSystemDrawer}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings2 className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
            <span className="hidden sm:inline">Instrucción del sistema</span>
            <span className="sm:hidden">Sistema</span>
          </button>
        </div>
      </div>

      {isWebModelId(session.model) && (
        <div className="px-4 md:px-6 py-2.5 bg-slate-50 border-b border-slate-200 space-y-2">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
            <div className="md:col-span-3">
              <label
                htmlFor="chat-web-url"
                className="block text-[11px] font-medium text-slate-700 mb-1"
              >
                URL de la página LLM
              </label>
              <input
                id="chat-web-url"
                type="text"
                value={webUrlDraft}
                onChange={(e) => setWebUrlDraft(e.target.value)}
                onBlur={() => commitWebConfig()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitWebConfig();
                  }
                }}
                placeholder="google.com"
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-200 rounded-md text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              />
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="chat-web-description"
                className="block text-[11px] font-medium text-slate-700 mb-1"
              >
                Descripción de navegación en la página
              </label>
              <input
                id="chat-web-description"
                type="text"
                value={webDescDraft}
                onChange={(e) => setWebDescDraft(e.target.value)}
                onBlur={() => commitWebConfig()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitWebConfig();
                  }
                }}
                placeholder="ir a la seccion IA"
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              />
            </div>

            <div className="md:col-span-2">
              <label
                htmlFor="chat-web-engine"
                className="block text-[11px] font-medium text-slate-700 mb-1"
              >
                Motor navegador
              </label>
              <select
                id="chat-web-engine"
                value={browserEngineDraft}
                onChange={(e) => {
                  const eng = e.target.value as WebBrowserEngine;
                  setBrowserEngineDraft(eng);
                  commitWebConfig({ browserEngine: eng });
                }}
                className="w-full px-2 py-1.5 text-xs bg-white border border-slate-200 rounded-md text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <option value="auto">Auto</option>
                <option value="chromium">Chromium</option>
                <option value="firefox">Firefox</option>
              </select>
            </div>

            <div className="md:col-span-3 flex items-center justify-between gap-2 pb-1">
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={webGovDraft}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setWebGovDraft(checked);
                    commitWebConfig({ computerGovernance: checked });
                  }}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>Gobernanza PC</span>
              </label>
              <button
                type="button"
                onClick={() => commitWebConfig()}
                className="px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100 cursor-pointer whitespace-nowrap"
              >
                Guardar ruta
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
            <span>Accesos rápidos:</span>
            {WEB_MODEL_PRESETS.filter((p) => p.value !== 'web-custom').map((preset) => (
              <button
                key={preset.value}
                type="button"
                onClick={() => {
                  setWebUrlDraft(preset.defaultUrl);
                  setWebDescDraft(preset.defaultDescription);
                  onUpdateModel(preset.value as ModelId);
                  onUpdateWebLlmConfig?.({
                    url: preset.defaultUrl,
                    description: preset.defaultDescription,
                    presetId: preset.value,
                    computerGovernance: webGovDraft,
                    browserEngine: browserEngineDraft,
                  });
                }}
                className="px-2 py-0.5 font-mono text-slate-700 bg-white border border-slate-200 rounded hover:border-blue-300 hover:text-blue-700 cursor-pointer"
              >
                {preset.defaultUrl.replace(/^https?:\/\/(www\.)?/, '')}
              </button>
            ))}
            <span className="text-slate-400">
              · Abre navegador real (Chromium o Firefox humano), sigue la descripción y ejecuta acciones en tu computador.
            </span>
          </div>
        </div>
      )}

      {showSystemDrawer && (
        <div className="px-6 py-3 bg-white border-b border-slate-200 space-y-3">
          <div>
            <label
              htmlFor="system-instruction-input"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              Instrucción de comportamiento para esta sesión
            </label>
            <textarea
              id="system-instruction-input"
              rows={2}
              value={session.systemInstruction}
              onChange={(e) => onUpdateSystemInstruction(e.target.value)}
              className="w-full text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 pt-1">
            <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <Cpu className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                <span>Residencia del agente (Computador real)</span>
              </div>
              {hostInfo ? (
                <div className="font-mono text-[11px] text-slate-600 space-y-0.5 tabular-nums">
                  <div>
                    {hostInfo.appName} · {hostInfo.platform} ({hostInfo.arch}) · {hostInfo.cpuCount} CPUs
                  </div>
                  <div>
                    RAM libre: {hostInfo.freeMemMb} / {hostInfo.totalMemMb} MB · Workspace: {hostInfo.workspaceFilesCount} archivo(s)
                  </div>
                  <div className="truncate">
                    Binarios: {hostInfo.availableBinaries.join(', ')}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">Cargando telemetría del computador...</div>
              )}
            </div>

            <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-800">
                  Cookies YouTube para yt-dlp ({hostInfo?.ytCookiesConfigured ? 'activas' : 'no configuradas'})
                </span>
                {hostInfo?.ytCookiesConfigured && (
                  <button
                    type="button"
                    onClick={handleClearCookies}
                    disabled={savingCookies}
                    className="inline-flex items-center gap-1 text-[11px] text-red-700 hover:text-red-800 font-medium cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" aria-hidden="true" />
                    <span>Eliminar</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={cookiesInput}
                  onChange={(e) => setCookiesInput(e.target.value)}
                  placeholder="Pega aquí contenido Netscape cookies.txt (opcional para descargar .mp4 de YouTube)"
                  className="flex-1 min-w-0 text-[11px] font-mono px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-800"
                />
                <button
                  type="button"
                  onClick={handleSaveCookies}
                  disabled={!cookiesInput.trim() || savingCookies}
                  className="px-2.5 py-1.5 text-[11px] font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {savingCookies ? 'Guardando...' : 'Guardar'}
                </button>
              </div>
              {cookiesStatusMsg && (
                <div className="text-[11px] text-slate-700">{cookiesStatusMsg}</div>
              )}
            </div>
          </div>

          <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                Cookies navegador Vía Web ({webCookiesStatus?.configured ? `${webCookiesStatus.count} activas` : 'no configuradas'})
              </span>
              {webCookiesStatus?.configured && (
                <button
                  type="button"
                  onClick={handleClearWebCookies}
                  disabled={savingWebCookies}
                  className="inline-flex items-center gap-1 text-[11px] text-red-700 hover:text-red-800 font-medium cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  <span>Eliminar</span>
                </button>
              )}
            </div>
            {webCookiesStatus?.domains && webCookiesStatus.domains.length > 0 && (
              <div className="text-[11px] font-mono text-slate-500 truncate">
                Dominios: {webCookiesStatus.domains.join(', ')}
              </div>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                aria-label="Cookies de navegador para modelos Vía Web"
                value={webCookiesInput}
                onChange={(e) => setWebCookiesInput(e.target.value)}
                placeholder="Pega JSON (EditThisCookie/Cookie-Editor) o Netscape cookies.txt para Google/ChatGPT/Gemini"
                className="flex-1 min-w-0 text-[11px] font-mono px-2.5 py-1.5 rounded border border-slate-200 bg-white text-slate-800"
              />
              <button
                type="button"
                onClick={handleSaveWebCookies}
                disabled={!webCookiesInput.trim() || savingWebCookies}
                className="px-2.5 py-1.5 text-[11px] font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {savingWebCookies ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
            {webCookiesMsg && (
              <div className="text-[11px] text-slate-700">{webCookiesMsg}</div>
            )}
          </div>

          <div className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5">
              <div className="font-semibold text-slate-800">
                Motores Vía Web disponibles en el servidor
              </div>
              <div className="font-mono text-[11px] text-slate-600">
                Chromium:{' '}
                {browserAvailability
                  ? browserAvailability.chromium?.available
                    ? 'disponible'
                    : 'no instalado'
                  : 'verificando...'}{' '}
                · Firefox:{' '}
                {browserAvailability
                  ? browserAvailability.firefox?.available
                    ? 'disponible'
                    : 'no instalado en servidor'
                  : 'verificando...'}
              </div>
              {firefoxInstallMsg && (
                <div className="text-[11px] text-slate-700">{firefoxInstallMsg}</div>
              )}
            </div>
            {browserAvailability && !browserAvailability.firefox?.available && (
              <button
                type="button"
                onClick={handleInstallFirefox}
                disabled={installingFirefox}
                className="px-2.5 py-1.5 text-[11px] font-medium rounded bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {installingFirefox ? 'Instalando Firefox...' : 'Instalar Firefox'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Timeline */}
      <div className="flex-1 overflow-y-auto px-6 py-6">
        <div className="max-w-4xl mx-auto space-y-6">
          {session.messages.length === 0 && !isRunning ? (
            <div className="py-8 space-y-6">
              <div className="space-y-2 max-w-2xl">
                <h2 className="text-xl font-semibold text-slate-900">
                  Envía un prompt con ejecución de herramientas reales
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  El agente puede leer y escribir en la memoria persistente, ejecutar comandos y scripts en la shell Bash dentro de <code className="text-xs bg-slate-200/70 px-1.5 py-0.5 rounded">./workspace</code> e invocar herramientas de servidores MCP conectados.
                </p>
              </div>

              <div className="space-y-3">
                <div className="text-xs font-semibold text-slate-500 tracking-wide">
                  Prompts de prueba rápida
                </div>
                <div className="grid grid-cols-1 gap-3">
                  {STARTER_PROMPTS.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={() => setPromptInput(item.prompt)}
                      className="text-left p-4 bg-white border border-slate-200 rounded-lg hover:border-blue-300 hover:bg-blue-50/30 transition-colors cursor-pointer"
                    >
                      <div className="text-sm font-semibold text-slate-900 mb-1">{item.title}</div>
                      <div className="text-xs text-slate-600 font-mono leading-relaxed break-words">
                        {item.prompt}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            session.messages.map((msg) => (
              <div key={msg.id} className="space-y-2">
                {msg.role === 'user' ? (
                  <div className="flex justify-end">
                    <div className="max-w-full sm:max-w-2xl bg-slate-900 text-white px-4 py-3 rounded-lg text-sm leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-semibold text-slate-700">Agente</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{msg.model || session.model}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        {new Date(msg.createdAt).toLocaleTimeString('es-ES', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    </div>

                    {msg.traces && msg.traces.length > 0 && (
                      <div className="space-y-2">
                        {msg.traces.map((trace) => (
                          <ToolTraceRow
                            key={trace.id}
                            trace={trace}
                            onRequestHotFix={isRunning ? undefined : handleRequestHotFix}
                          />
                        ))}
                      </div>
                    )}

                    {msg.error ? (
                      <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 flex items-start gap-2.5">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" aria-hidden="true" />
                        <div className="space-y-1">
                          <div className="font-semibold">Error al procesar el prompt</div>
                          <div className="text-xs font-mono whitespace-pre-wrap">{msg.error}</div>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <div className="p-4 bg-white border border-slate-200 rounded-lg text-sm text-slate-800 leading-relaxed whitespace-pre-wrap break-words">
                          {msg.content}
                        </div>
                        <ChatMediaPresentationBlock
                          items={collectChatPresentationMedia(msg.traces)}
                          onRequestHotFix={isRunning ? undefined : handleRequestHotFix}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))
          )}

          {isRunning && (
            <div className="space-y-3">
              <div className="flex items-center gap-2 text-xs text-blue-700 font-medium">
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>{liveStatus || 'Procesando solicitud...'}</span>
              </div>
              {liveTraces.length > 0 && (
                <div className="space-y-2">
                  {liveTraces.map((trace) => (
                    <ToolTraceRow
                      key={trace.id}
                      trace={trace}
                    />
                  ))}
                  <ChatMediaPresentationBlock
                    items={collectChatPresentationMedia(liveTraces)}
                  />
                </div>
              )}
            </div>
          )}

          <div ref={bottomRef} />
        </div>
      </div>

      {/* Prompt Composer */}
      <div className="p-4 bg-white border-t border-slate-200">
        <form onSubmit={handleSubmit} className="max-w-4xl mx-auto space-y-2">
          {(isRecording || isTranscribing || voiceError) && (
            <div
              className={`px-3 py-2 rounded-md text-xs flex items-center gap-2 ${
                voiceError
                  ? 'bg-red-50 border border-red-200 text-red-700'
                  : isRecording
                    ? 'bg-red-50 border border-red-200 text-red-700 font-medium'
                    : 'bg-blue-50 border border-blue-200 text-blue-700 font-medium'
              }`}
            >
              {voiceError ? (
                <>
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{voiceError}</span>
                </>
              ) : isRecording ? (
                <>
                  <Mic className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    Escuchando desde el micrófono ({recMinutes}:{recSecs}) · Pulsa Detener para transcribir al prompt con Gemini
                  </span>
                </>
              ) : (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
                  <span>Transcribiendo tu voz al prompt con Gemini 3.5 Transcribe...</span>
                </>
              )}
            </div>
          )}

          <label htmlFor="prompt-composer" className="sr-only">
            Escribe un prompt para el agente
          </label>
          <div className="flex items-end gap-2 sm:gap-3">
            <textarea
              ref={textareaRef}
              id="prompt-composer"
              rows={3}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Escribe o dicta por voz tu prompt aquí (ej. descarga un enlace de Drive, ejecuta bash, consulta memoria o invoca MCP)... Ctrl+Enter para enviar"
              className="flex-1 min-w-0 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
            />
            <div className="flex items-center gap-2 shrink-0">
              <button
                id="voice-dictation-btn"
                type="button"
                onClick={handleToggleVoice}
                disabled={isRunning || isTranscribing}
                title={
                  isRecording
                    ? 'Detener grabación y transcribir al prompt'
                    : 'Escuchar por micrófono y dictar al prompt con Gemini'
                }
                aria-label={isRecording ? 'Detener dictado por voz' : 'Dictar prompt por voz'}
                className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  isRecording
                    ? 'bg-red-600 text-white border-red-600 hover:bg-red-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {isTranscribing ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : isRecording ? (
                  <Square className="w-3.5 h-3.5 fill-current" aria-hidden="true" />
                ) : (
                  <Mic className="w-4 h-4 text-slate-600" aria-hidden="true" />
                )}
                {isRecording ? (
                  <span className="font-mono tabular-nums">{recMinutes}:{recSecs}</span>
                ) : (
                  <span className="hidden sm:inline">
                    {isTranscribing ? 'Transcribiendo...' : 'Escuchar'}
                  </span>
                )}
              </button>

              <button
                type="submit"
                disabled={isRunning || isTranscribing || !promptInput.trim()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="w-4 h-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{isRunning ? 'Ejecutando...' : 'Enviar prompt'}</span>
                <span className="sm:hidden">{isRunning ? '...' : 'Enviar'}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

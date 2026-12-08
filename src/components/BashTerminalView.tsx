import { FileText, Folder, Loader2, Play, RefreshCw, Terminal, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { formatBytes } from '../lib/agentUtils';
import type { BashExecutionResult, WorkspaceFileItem } from '../types';
import { WorkspaceMediaPreview } from './WorkspaceMediaPreview';

interface BashTerminalViewProps {
  history: BashExecutionResult[];
  files: WorkspaceFileItem[];
  workspaceDir: string;
  onRunCommand: (command: string) => Promise<void>;
  onRefreshFiles: (subdir?: string) => Promise<void>;
  onDeleteFile: (path: string) => Promise<void>;
}

export function BashTerminalView({
  history,
  files,
  workspaceDir,
  onRunCommand,
  onRefreshFiles,
  onDeleteFile,
}: BashTerminalViewProps) {
  const [command, setCommand] = useState('');
  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string | null>(null);
  const [previewContent, setPreviewContent] = useState<string>('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [currentSubdir, setCurrentSubdir] = useState('');

  const handleExec = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!command.trim() || running) return;
    setRunning(true);
    setErrorMsg(null);
    try {
      await onRunCommand(command.trim());
      setCommand('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const isImageFile = (p: string) => /\.(png|jpe?g|webp|gif)$/i.test(p);
  const isVideoFile = (p: string) => /\.(mp4|webm|mov)$/i.test(p);
  const isAudioFile = (p: string) => /\.(mp3|wav|ogg|m4a)$/i.test(p);

  const handleOpenItem = async (item: WorkspaceFileItem) => {
    if (item.isDirectory) {
      setCurrentSubdir(item.relativePath);
      await onRefreshFiles(item.relativePath);
      return;
    }
    setPreviewPath(item.relativePath);
    if (isImageFile(item.relativePath) || isVideoFile(item.relativePath) || isAudioFile(item.relativePath)) {
      setPreviewContent('');
      setLoadingPreview(false);
      return;
    }
    setLoadingPreview(true);
    try {
      const res = await fetch(
        `/api/workspace/file?path=${encodeURIComponent(item.relativePath)}`
      );
      const data = await res.json();
      if (!res.ok) {
        setPreviewContent(data.error || 'No se pudo leer el archivo.');
      } else {
        setPreviewContent(data.content);
      }
    } catch (err) {
      setPreviewContent(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleNavigateUp = async () => {
    const parts = currentSubdir.split('/').filter(Boolean);
    parts.pop();
    const next = parts.join('/');
    setCurrentSubdir(next);
    await onRefreshFiles(next);
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row h-full min-h-0 bg-slate-50 overflow-hidden">
      {/* Left: Bash Shell Console */}
      <div className="flex-1 flex flex-col min-w-0 border-b lg:border-b-0 lg:border-r border-slate-200">
        <div className="px-6 py-4 bg-white border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-slate-900">Terminal Bash</h1>
            <p className="text-xs text-slate-500 font-mono truncate">
              Directorio: {workspaceDir || './workspace'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setCommand('uname -a && ls -la')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              Inspeccionar entorno
            </button>
          </div>
        </div>

        <form onSubmit={handleExec} className="p-4 bg-white border-b border-slate-200 flex items-center gap-3">
          <div className="flex-1 flex items-center gap-2 border border-slate-200 rounded-lg px-3 py-2 bg-slate-50 focus-within:bg-white focus-within:ring-2 focus-within:ring-blue-600">
            <Terminal className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
            <label htmlFor="bash-command-input" className="sr-only">
              Comando Bash
            </label>
            <input
              id="bash-command-input"
              type="text"
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="Ej. ls -la, python3 --version, unzip -l archivo.zip..."
              className="flex-1 bg-transparent text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={running || !command.trim()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {running ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{running ? 'Ejecutando' : 'Ejecutar'}</span>
          </button>
        </form>

        {errorMsg && (
          <div className="mx-4 mt-4 p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-mono">
            {errorMsg}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {history.length === 0 ? (
            <div className="p-8 text-center bg-white border border-slate-200 rounded-lg">
              <p className="text-sm font-medium text-slate-900 mb-1">
                Sin ejecuciones manuales todavía
              </p>
              <p className="text-xs text-slate-500">
                Escribe un comando Bash arriba para ejecutarlo directamente dentro de ./workspace.
              </p>
            </div>
          ) : (
            history.map((item) => (
              <div
                key={item.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-4 bg-slate-50/70">
                  <code className="text-xs font-mono font-medium text-slate-900 truncate">
                    $ {item.command}
                  </code>
                  <div className="flex items-center gap-2 text-xs font-mono tabular-nums shrink-0">
                    <span
                      className={
                        item.exitCode === 0 ? 'text-emerald-700 font-semibold' : 'text-red-700 font-semibold'
                      }
                    >
                      exit {item.exitCode}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className="text-slate-500">{item.durationMs} ms</span>
                  </div>
                </div>
                <pre className="p-4 bg-slate-900 text-slate-100 text-xs font-mono overflow-x-auto max-h-80 overflow-y-auto whitespace-pre-wrap break-words">
                  {item.stdout || item.stderr
                    ? [item.stdout, item.stderr ? `[stderr]\n${item.stderr}` : '']
                        .filter(Boolean)
                        .join('\n')
                    : '(sin salida en stdout/stderr)'}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Right: Workspace Files Explorer */}
      <div className="w-full lg:w-96 shrink-0 flex flex-col bg-white min-h-0">
        <div className="px-4 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900">Archivos en workspace</h2>
            <p className="text-xs text-slate-500 font-mono truncate">
              /{currentSubdir || ''}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {currentSubdir && (
              <button
                type="button"
                onClick={handleNavigateUp}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Subir
              </button>
            )}
            <button
              type="button"
              onClick={() => onRefreshFiles(currentSubdir)}
              aria-label="Actualizar lista de archivos"
              className="p-1.5 text-slate-600 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {files.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              El directorio está vacío. Descarga o crea archivos desde el chat o la terminal.
            </div>
          ) : (
            files.map((file) => (
              <div
                key={file.relativePath}
                className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-slate-50"
              >
                <button
                  type="button"
                  onClick={() => handleOpenItem(file)}
                  className="flex-1 flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
                >
                  {file.isDirectory ? (
                    <Folder className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
                  ) : (
                    <FileText className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-slate-900 truncate">
                      {file.name}
                    </div>
                    <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {file.isDirectory ? 'Directorio' : formatBytes(file.sizeBytes)}
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteFile(file.relativePath)}
                  aria-label={`Eliminar '${file.name}'`}
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>
            ))
          )}
        </div>

        {previewPath && (
          <div className="border-t border-slate-200 bg-slate-50 p-3 space-y-2 max-h-72 flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-mono font-medium text-slate-800 truncate">
                {previewPath}
              </span>
              <button
                type="button"
                onClick={() => setPreviewPath(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            {isImageFile(previewPath) || isVideoFile(previewPath) || isAudioFile(previewPath) ? (
              <div className="flex-1 overflow-auto">
                <WorkspaceMediaPreview path={previewPath} />
              </div>
            ) : (
              <pre className="flex-1 overflow-auto p-2.5 bg-white border border-slate-200 rounded text-[11px] font-mono text-slate-800 whitespace-pre-wrap break-words">
                {loadingPreview ? 'Cargando contenido...' : previewContent}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

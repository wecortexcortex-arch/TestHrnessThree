import { AlertTriangle, Loader2, RefreshCw, Wrench } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  formatBytes,
  isImageWorkspacePath,
  isVideoWorkspacePath,
} from '../lib/agentUtils';

interface MediaProbeInfo {
  path: string;
  exists: boolean;
  sizeBytes: number;
  mimeType: string;
  mediaKind: 'video' | 'audio' | 'image' | 'other';
  isZeroBytes: boolean;
  looksLikeHtmlOrText: boolean;
  validMedia: boolean;
  browserCompatible: boolean;
  needsTranscode: boolean;
  videoCodec?: string;
  audioCodec?: string;
  width?: number;
  height?: number;
  durationSeconds?: number;
  diagnosis: string;
}

interface WorkspaceMediaPreviewProps {
  path: string;
  className?: string;
  onRequestHotFix?: (mediaPath: string, diagnosis: string) => void;
}

function isAudioPath(filePath: string): boolean {
  const clean = filePath.trim().toLowerCase().split('?')[0];
  return (
    clean.endsWith('.mp3') ||
    clean.endsWith('.wav') ||
    clean.endsWith('.ogg') ||
    clean.endsWith('.m4a')
  );
}

export function WorkspaceMediaPreview({
  path,
  className = '',
  onRequestHotFix,
}: WorkspaceMediaPreviewProps) {
  const [activePath, setActivePath] = useState(path);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [probe, setProbe] = useState<MediaProbeInfo | null>(null);
  const [probing, setProbing] = useState(false);
  const [playbackError, setPlaybackError] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [repairError, setRepairError] = useState('');

  useEffect(() => {
    setActivePath(path);
    setPlaybackError(false);
    setRepairError('');
    setProbe(null);
  }, [path]);

  const runProbe = useCallback(async (targetPath: string) => {
    setProbing(true);
    try {
      const res = await fetch(
        `/api/workspace/media-probe?path=${encodeURIComponent(targetPath)}`
      );
      if (res.ok) {
        const data = (await res.json()) as MediaProbeInfo;
        setProbe(data);
        if (!data.validMedia) {
          setPlaybackError(true);
        }
      }
    } catch {
      // keep silent if probe fails transiently
    } finally {
      setProbing(false);
    }
  }, []);

  useEffect(() => {
    if (isVideoWorkspacePath(activePath) || isAudioPath(activePath)) {
      void runProbe(activePath);
    }
  }, [activePath, reloadNonce, runProbe]);

  const handleMediaError = () => {
    setPlaybackError(true);
    void runProbe(activePath);
  };

  const handleTranscodeRepair = async () => {
    if (repairing) return;
    setRepairing(true);
    setRepairError('');
    try {
      const res = await fetch('/api/workspace/media-repair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: activePath }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      if (typeof data.outputPath === 'string' && data.outputPath) {
        setActivePath(data.outputPath);
      }
      if (data.probe) {
        setProbe(data.probe as MediaProbeInfo);
      }
      setPlaybackError(false);
      setReloadNonce((n) => n + 1);
    } catch (err) {
      setRepairError(err instanceof Error ? err.message : String(err));
    } finally {
      setRepairing(false);
    }
  };

  const rawUrl = `/api/workspace/raw?path=${encodeURIComponent(activePath)}${
    reloadNonce > 0 ? `&v=${reloadNonce}` : ''
  }`;
  const isVideo = isVideoWorkspacePath(activePath);
  const isImage = isImageWorkspacePath(activePath);
  const isAudio = isAudioPath(activePath);

  const shouldShowErrorCard =
    playbackError || (probe !== null && !probe.validMedia);

  if (shouldShowErrorCard) {
    const diagnosis =
      probe?.diagnosis ||
      'El navegador no pudo reproducir el archivo (formato, códec o MIME no compatible).';

    return (
      <div
        className={`rounded-lg border border-red-200 bg-red-50/60 p-3 space-y-2.5 text-xs ${className}`}
      >
        <div className="flex items-start gap-2">
          <AlertTriangle
            className="w-4 h-4 text-red-600 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="font-semibold text-red-900">
              No se pudo reproducir el medio en la vista previa
            </div>
            <div className="font-mono text-[11px] text-red-800 break-all">
              {activePath}
              {probe ? ` · ${formatBytes(probe.sizeBytes)} · ${probe.mimeType}` : ''}
            </div>
            <p className="text-red-800 leading-relaxed">{diagnosis}</p>
            {repairError && (
              <p className="text-[11px] font-mono text-red-700 bg-white border border-red-200 rounded px-2 py-1">
                {repairError}
              </p>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {probe?.validMedia && probe.needsTranscode && (
            <button
              type="button"
              onClick={handleTranscodeRepair}
              disabled={repairing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              {repairing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{repairing ? 'Convirtiendo...' : 'Convertir a MP4 H.264'}</span>
            </button>
          )}

          {onRequestHotFix && (
            <button
              type="button"
              onClick={() => onRequestHotFix(activePath, diagnosis)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-slate-900 text-white font-medium hover:bg-slate-800 cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Corregir con agente en caliente</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setPlaybackError(false);
              setReloadNonce((n) => n + 1);
            }}
            disabled={probing}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white border border-slate-200 text-slate-700 font-medium hover:bg-slate-50 cursor-pointer"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${probing ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Reintentar vista</span>
          </button>
        </div>
      </div>
    );
  }

  if (isVideo) {
    return (
      <div className={`space-y-1.5 ${className}`}>
        <video
          key={`${activePath}-${reloadNonce}`}
          src={rawUrl}
          controls
          preload="metadata"
          onError={handleMediaError}
          className="rounded-md border border-slate-200 max-h-64 w-full bg-black"
        />
        {probe?.validMedia && probe.needsTranscode && (
          <div className="flex items-center justify-between gap-2 text-[11px] bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5 text-amber-900">
            <span className="truncate">{probe.diagnosis}</span>
            <button
              type="button"
              onClick={handleTranscodeRepair}
              disabled={repairing}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-blue-600 text-white font-medium hover:bg-blue-700 shrink-0 cursor-pointer"
            >
              {repairing ? (
                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
              ) : (
                <Wrench className="w-3 h-3" aria-hidden="true" />
              )}
              <span>Convertir H.264</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  if (isImage) {
    return (
      <img
        key={`${activePath}-${reloadNonce}`}
        src={rawUrl}
        alt={`Vista de ${activePath}`}
        referrerPolicy="no-referrer"
        onError={handleMediaError}
        className={`rounded-md border border-slate-200 max-h-64 w-auto object-contain bg-white ${className}`}
      />
    );
  }

  if (isAudio) {
    return (
      <audio
        key={`${activePath}-${reloadNonce}`}
        src={rawUrl}
        controls
        preload="metadata"
        onError={handleMediaError}
        className={`w-full ${className}`}
      />
    );
  }

  return null;
}

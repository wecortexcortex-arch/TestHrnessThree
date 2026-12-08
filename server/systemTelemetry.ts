import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { LabComputerResources, LabEnterprise } from '../src/types';
import { getInstalledLocalModelId, isLocalLlmHealthy } from './localLlm';
import { WORKSPACE_DIR } from './storage';

const execFileAsync = promisify(execFile);

function getDirSizeBytes(dirPath: string): number {
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dirPath, ent.name);
      try {
        if (ent.isDirectory()) {
          total += getDirSizeBytes(full);
        } else {
          total += fs.statSync(full).size;
        }
      } catch {
        // ignore transient files
      }
    }
  } catch {
    // ignore
  }
  return total;
}

export function measureTmpRenderCacheBytes(): number {
  const tmpDir = os.tmpdir();
  let total = 0;
  try {
    for (const name of fs.readdirSync(tmpDir)) {
      if (name.startsWith('hyperframes-extract-cache-')) {
        total += getDirSizeBytes(path.join(tmpDir, name));
      }
    }
  } catch {
    // ignore
  }
  return total;
}

export async function cleanTempRenderCache(): Promise<{
  freedBytes: number;
  removedDirs: string[];
  message: string;
}> {
  const tmpDir = os.tmpdir();
  const removedDirs: string[] = [];
  let freedBytes = 0;
  try {
    for (const name of fs.readdirSync(tmpDir)) {
      if (name.startsWith('hyperframes-extract-cache-')) {
        const full = path.join(tmpDir, name);
        freedBytes += getDirSizeBytes(full);
        fs.rmSync(full, { recursive: true, force: true });
        removedDirs.push(full);
      }
    }
  } catch {
    // ignore
  }
  const mb = (freedBytes / (1024 * 1024)).toFixed(2);
  return {
    freedBytes,
    removedDirs,
    message:
      removedDirs.length > 0
        ? `Se limpiaron ${removedDirs.length} carpeta(s) de caché (${mb} MB liberados).`
        : 'Caché temporal $TMPDIR/hyperframes-extract-cache-* limpia (0 bytes acumulados).',
  };
}

export async function collectComputerResources(
  lab?: LabEnterprise | null
): Promise<LabComputerResources> {
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model || 'CPU estándar';
  const cpuCores = cpus.length || 1;
  const loadAvg1m = Math.round((os.loadavg()[0] || 0) * 100) / 100;
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const ramTotalGb = Math.round((totalBytes / 1024 ** 3) * 10) / 10;
  const ramFreeGb = Math.round((freeBytes / 1024 ** 3) * 10) / 10;
  const ramUsedPercent = Math.round(((totalBytes - freeBytes) / totalBytes) * 100);

  let diskTotalGb = 0;
  let diskFreeGb = 0;
  try {
    const { stdout } = await execFileAsync('df', ['-k', WORKSPACE_DIR]);
    const lines = stdout.trim().split('\n');
    const parts = (lines[lines.length - 1] || '').trim().split(/\s+/);
    if (parts.length >= 4) {
      diskTotalGb = Math.round((Number(parts[1]) / (1024 * 1024)) * 10) / 10;
      diskFreeGb = Math.round((Number(parts[3]) / (1024 * 1024)) * 10) / 10;
    }
  } catch {
    // ignore df failure
  }

  let gpuSummary = 'Renderizado por CPU (libx264 / WebGL software)';
  try {
    const { stdout } = await execFileAsync('nvidia-smi', [
      '--query-gpu=name,memory.total',
      '--format=csv,noheader',
    ]);
    if (stdout.trim()) {
      gpuSummary = `NVIDIA GPU: ${stdout.trim()}`;
    }
  } catch {
    if (fs.existsSync('/dev/dri/renderD128')) {
      gpuSummary = 'Aceleración VAAPI/DRI disponible (/dev/dri/renderD128)';
    }
  }

  let activeRenderProcesses = 0;
  try {
    const { stdout } = await execFileAsync('pgrep', ['-c', '-f', 'ffmpeg|remotion|hyperframes']);
    activeRenderProcesses = Number.parseInt(stdout.trim(), 10) || 0;
  } catch {
    activeRenderProcesses = 0;
  }

  const localHealthy = await isLocalLlmHealthy();
  const installedLocal = getInstalledLocalModelId();
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY);

  const llmBrainActive = hasGeminiKey
    ? 'Gemini API + Local Qwen disponible'
    : localHealthy
      ? `LLM Local activo (${installedLocal || 'qwen3.5-2b-heretic'} en 127.0.0.1:11435)`
      : installedLocal
        ? `LLM Local instalado (${installedLocal}, listo para arrancar)`
        : 'Sin clave Gemini API ni modelo local iniciado';

  const ttsEngineActive = hasGeminiKey
    ? 'Gemini TTS (gemini-3.8-flash-lite-tts) + respaldo voz español'
    : 'Voz en off en español (TTS neural + FFmpeg silenceremove & loudnorm)';

  const tools = lab?.engineering?.externalTools || [];
  const plannedInstalls = tools
    .filter((t) => t.actionPlan === 'instalar' || (t.status !== 'instalado' && t.status !== 'desinstalado' && Boolean(t.installCommand)))
    .map((t) => `${t.name}${t.resourceImpact ? ` (${t.resourceImpact})` : ''}`);

  const plannedUninstalls = tools
    .filter((t) => t.actionPlan === 'desinstalar')
    .map((t) => t.name);

  return {
    cpuModel,
    cpuCores,
    loadAvg1m,
    ramTotalGb,
    ramFreeGb,
    ramUsedPercent,
    diskTotalGb,
    diskFreeGb,
    tmpCacheBytes: measureTmpRenderCacheBytes(),
    gpuSummary,
    activeRenderProcesses,
    maxParallelRenders: 2,
    llmBrainActive,
    ttsEngineActive,
    plannedInstalls,
    plannedUninstalls,
    capturedAt: new Date().toISOString(),
  };
}

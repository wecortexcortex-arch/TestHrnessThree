import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { promisify } from 'node:util';
import type { LocalModelId } from '../src/types';

const execFileAsync = promisify(execFile);
const DEFAULT_LLAMA_BIN_URL =
  'https://github.com/ggml-org/llama.cpp/releases/download/b13075/llama-b13075-bin-ubuntu-x64.tar.gz';

const LOCAL_LLM_DIR = path.resolve(process.cwd(), '.agent-data', 'local-llm');
const BIN_DIR = path.join(LOCAL_LLM_DIR, 'bin');
const MODELS_DIR = path.join(LOCAL_LLM_DIR, 'models');
const SERVER_BIN = path.join(BIN_DIR, 'llama-server');
const LOCAL_PORT = 11435;
const LOCAL_BASE_URL = `http://127.0.0.1:${LOCAL_PORT}`;

export const DEFAULT_LOCAL_MODEL_ID: LocalModelId = 'local-qwen3.5-2b-heretic';
export const MAX_LOCAL_PARALLEL_SLOTS = 2;

interface LocalModelSpec {
  id: LocalModelId;
  label: string;
  filename: string;
  downloadUrl: string;
  extraArgs: string[];
}

export const LOCAL_MODEL_CATALOG: Record<LocalModelId, LocalModelSpec> = {
  'local-qwen3.5-2b-heretic': {
    id: 'local-qwen3.5-2b-heretic',
    label: 'Qwen 3.5 2B Heretic (Uncensored Q4_K_M)',
    filename: 'qwen3.5-2b-heretic-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Peymandc/Qwen3.5-2B-Uncensored-Heretic-Peymandc-GGUF/resolve/main/Qwen3.5-2B-Uncensored-Heretic-Peymandc.Q4_K_M.gguf',
    extraArgs: ['--reasoning', 'off'],
  },
  'local-qwen2.5-1.5b': {
    id: 'local-qwen2.5-1.5b',
    label: 'Qwen 2.5 1.5B Instruct (Q4_K_M)',
    filename: 'qwen2.5-1.5b-instruct-q4_k_m.gguf',
    downloadUrl:
      'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    extraArgs: [],
  },
};

let serverProc: ChildProcess | null = null;
let activeModelId: LocalModelId | null = null;
let startPromise: Promise<void> | null = null;

function getModelPath(modelId: LocalModelId): string {
  return path.join(MODELS_DIR, LOCAL_MODEL_CATALOG[modelId].filename);
}

export function isLocalServerBinaryInstalled(): boolean {
  return fs.existsSync(SERVER_BIN);
}

export function isLocalModelInstalled(modelId: LocalModelId = DEFAULT_LOCAL_MODEL_ID): boolean {
  return isLocalServerBinaryInstalled() && fs.existsSync(getModelPath(modelId));
}

export function getInstalledLocalModelId(): LocalModelId | null {
  if (!isLocalServerBinaryInstalled()) return null;
  for (const id of Object.keys(LOCAL_MODEL_CATALOG) as LocalModelId[]) {
    if (fs.existsSync(getModelPath(id))) {
      return id;
    }
  }
  return null;
}

export async function isLocalLlmHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`${LOCAL_BASE_URL}/health`, {
      signal: AbortSignal.timeout(1500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

function pruneOtherGgufFiles(keepFilename: string): void {
  if (!fs.existsSync(MODELS_DIR)) return;
  for (const entry of fs.readdirSync(MODELS_DIR)) {
    if (entry !== keepFilename && (entry.endsWith('.gguf') || entry.endsWith('.part'))) {
      try {
        fs.unlinkSync(path.join(MODELS_DIR, entry));
      } catch {
        // ignore
      }
    }
  }
}

async function downloadModelFile(
  spec: LocalModelSpec,
  destPath: string,
  onStatus?: (msg: string) => void
): Promise<void> {
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  pruneOtherGgufFiles(spec.filename);

  const partPath = `${destPath}.part`;
  onStatus?.(`Descargando ${spec.label}...`);

  const response = await fetch(spec.downloadUrl, {
    redirect: 'follow',
    signal: AbortSignal.timeout(600000),
  });
  if (!response.ok || !response.body) {
    throw new Error(
      `No se pudo descargar ${spec.label} (HTTP ${response.status} ${response.statusText})`
    );
  }

  const totalBytes = Number(response.headers.get('content-length') || 0);
  let downloaded = 0;
  let lastReportedMb = -1;

  const fileStream = fs.createWriteStream(partPath);
  const nodeStream = Readable.fromWeb(
    response.body as unknown as Parameters<typeof Readable.fromWeb>[0]
  );

  await new Promise<void>((resolve, reject) => {
    nodeStream.on('data', (chunk: Buffer) => {
      downloaded += chunk.length;
      const mb = Math.floor(downloaded / (1024 * 1024));
      if (mb >= lastReportedMb + 100) {
        lastReportedMb = mb;
        const totalStr = totalBytes
          ? ` / ${Math.round(totalBytes / (1024 * 1024))} MB`
          : '';
        onStatus?.(`Descargando ${spec.label}: ${mb} MB${totalStr}...`);
      }
    });
    nodeStream.on('error', (err) => {
      fileStream.destroy();
      reject(err);
    });
    fileStream.on('error', (err) => reject(err));
    fileStream.on('finish', () => resolve());
    nodeStream.pipe(fileStream);
  });

  fs.renameSync(partPath, destPath);
}

async function resolveLlamaBinUrl(): Promise<string> {
  try {
    const res = await fetch('https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8', {
      headers: { 'User-Agent': 'consola-agente' },
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const releases = (await res.json()) as Array<{
        assets?: Array<{ name?: string; browser_download_url?: string }>;
      }>;
      for (const rel of releases) {
        const asset = (rel.assets || []).find(
          (a) =>
            typeof a.name === 'string' &&
            /^llama-.*-bin-ubuntu-x64\.tar\.gz$/i.test(a.name)
        );
        if (asset?.browser_download_url) {
          return asset.browser_download_url;
        }
      }
    }
  } catch {
    // fallback to known stable build
  }
  return DEFAULT_LLAMA_BIN_URL;
}

async function ensureLocalServerBinary(onStatus?: (msg: string) => void): Promise<void> {
  if (isLocalServerBinaryInstalled()) return;
  fs.mkdirSync(BIN_DIR, { recursive: true });
  onStatus?.('Instalando binario llama-server para ejecución local...');
  const binUrl = await resolveLlamaBinUrl();
  const tgzPath = path.join(LOCAL_LLM_DIR, 'llama-bin.tar.gz');
  try {
    const response = await fetch(binUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(180000),
    });
    if (!response.ok || !response.body) {
      throw new Error(`No se pudo descargar llama-server (HTTP ${response.status})`);
    }
    const fileStream = fs.createWriteStream(tgzPath);
    const nodeStream = Readable.fromWeb(
      response.body as unknown as Parameters<typeof Readable.fromWeb>[0]
    );
    await new Promise<void>((resolve, reject) => {
      nodeStream.on('error', (err) => {
        fileStream.destroy();
        reject(err);
      });
      fileStream.on('error', (err) => reject(err));
      fileStream.on('finish', () => resolve());
      nodeStream.pipe(fileStream);
    });
    await execFileAsync(
      'tar',
      ['-xzf', tgzPath, '-C', BIN_DIR, '--strip-components=1', '--wildcards', '*/llama-server', '*/*.so*'],
      { maxBuffer: 4 * 1024 * 1024 }
    );
    fs.chmodSync(SERVER_BIN, 0o755);
  } finally {
    if (fs.existsSync(tgzPath)) {
      try {
        fs.unlinkSync(tgzPath);
      } catch {
        // ignore cleanup error
      }
    }
  }
}

export async function ensureLocalLlmRunning(
  modelId: LocalModelId = DEFAULT_LOCAL_MODEL_ID,
  onStatus?: (msg: string) => void
): Promise<void> {
  if (activeModelId === modelId && (await isLocalLlmHealthy())) {
    return;
  }

  // If an external/previous llama-server instance is already healthy on port 11435 and model matches/exists, reuse it!
  if (!serverProc && (await isLocalLlmHealthy()) && isLocalModelInstalled(modelId)) {
    activeModelId = modelId;
    return;
  }

  // Wait if another startup/switch is already in flight
  if (startPromise) {
    await startPromise;
    if (activeModelId === modelId && (await isLocalLlmHealthy())) {
      return;
    }
  }

  startPromise = (async () => {
    try {
      const spec = LOCAL_MODEL_CATALOG[modelId];
      const modelPath = getModelPath(modelId);

      // Stop previous model server if switching models
      if (serverProc && activeModelId !== modelId) {
        onStatus?.(`Cambiando servidor local a ${spec.label}...`);
        stopLocalLlm();
        await new Promise((r) => setTimeout(r, 500));
      } else if (await isLocalLlmHealthy()) {
        activeModelId = modelId;
        return;
      }

      await ensureLocalServerBinary(onStatus);

      if (!fs.existsSync(modelPath)) {
        await downloadModelFile(spec, modelPath, onStatus);
      } else {
        pruneOtherGgufFiles(spec.filename);
      }

      onStatus?.(`Cargando ${spec.label} en memoria...`);

      const env: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string') env[k] = v;
      }
      env.LD_LIBRARY_PATH = env.LD_LIBRARY_PATH
        ? `${BIN_DIR}:${env.LD_LIBRARY_PATH}`
        : BIN_DIR;

      const args = [
        '-m',
        modelPath,
        '--host',
        '127.0.0.1',
        '--port',
        String(LOCAL_PORT),
        '-np',
        String(MAX_LOCAL_PARALLEL_SLOTS),
        '-c',
        '16384',
        '--cont-batching',
        '-t',
        '3',
        '--jinja',
        ...spec.extraArgs,
      ];

      const proc = spawn(SERVER_BIN, args, {
        cwd: process.cwd(),
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      serverProc = proc;
      activeModelId = modelId;

      proc.on('exit', () => {
        if (serverProc === proc) {
          serverProc = null;
          activeModelId = null;
        }
      });

      const deadline = Date.now() + 45000;
      while (Date.now() < deadline) {
        if (await isLocalLlmHealthy()) {
          return;
        }
        if (proc.exitCode !== null) {
          throw new Error(
            `llama-server terminó inesperadamente (código ${proc.exitCode}).`
          );
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      throw new Error('Tiempo de espera agotado al iniciar llama-server.');
    } finally {
      startPromise = null;
    }
  })();

  return startPromise;
}

export function stopLocalLlm(): void {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill('SIGTERM');
    } catch {
      // ignore
    }
    serverProc = null;
  }
  activeModelId = null;
}

export function getLocalLlmEndpoint(): string {
  return `${LOCAL_BASE_URL}/v1/chat/completions`;
}

export async function getLocalLlmStatus() {
  const running = await isLocalLlmHealthy();
  const currentId = activeModelId || getInstalledLocalModelId() || DEFAULT_LOCAL_MODEL_ID;
  const spec = LOCAL_MODEL_CATALOG[currentId];
  return {
    installed: isLocalModelInstalled(currentId),
    serverBinaryInstalled: isLocalServerBinaryInstalled(),
    running,
    modelId: currentId,
    modelName: spec.label,
    port: LOCAL_PORT,
    parallelSlots: MAX_LOCAL_PARALLEL_SLOTS,
    availableModels: Object.values(LOCAL_MODEL_CATALOG).map((m) => ({
      id: m.id,
      label: m.label,
      installed: isLocalModelInstalled(m.id),
    })),
  };
}

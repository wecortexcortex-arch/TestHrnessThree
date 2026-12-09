import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { formatBytes } from '../src/lib/agentUtils';
import {
  detectDesktopAndWindowManager,
  detectHostProgramsAndIde,
  parseOsReleaseContent,
} from '../src/lib/hostEnvironment';
import { AGENT_DATA_DIR, WORKSPACE_DIR } from './storage';

const execFileAsync = promisify(execFile);

export const PROJECT_ROOT = process.cwd();
export const YT_COOKIES_FILE = path.join(AGENT_DATA_DIR, 'yt-cookies.txt');

export interface HostSnapshot {
  appName: string;
  appFramework: string;
  port: number;
  projectRoot: string;
  workspaceDir: string;
  hostname: string;
  username: string;
  platform: string;
  osPrettyName: string;
  arch: string;
  cpuModel: string;
  cpuCount: number;
  totalMemMb: number;
  freeMemMb: number;
  nodeVersion: string;
  desktopEnvironment: string;
  windowManager: string;
  displayServer: string;
  hostPrograms: string[];
  containerOrCloud: string | null;
  hostResidenceSummary: string;
  availableBinaries: string[];
  ytCookiesConfigured: boolean;
  workspaceFilesCount: number;
  workspaceTopFiles: Array<{ name: string; sizeBytes: number }>;
  workspaceSummary: string;
  capturedAt: string;
}

const HOST_BIN_CANDIDATES = [
  'python3',
  'node',
  'npm',
  'bun',
  'ffmpeg',
  'ffprobe',
  'yt-dlp',
  'curl',
  'git',
  'unzip',
];

function findExecutableInPath(binName: string): boolean {
  if (binName === 'yt-dlp' && fs.existsSync('/usr/local/bin/yt-dlp')) {
    return true;
  }
  const rawPath = process.env.PATH || '/usr/local/bin:/usr/bin:/bin';
  for (const dir of rawPath.split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, binName);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return true;
    } catch {
      // continue scanning PATH
    }
  }
  return false;
}

function listWorkspaceSummary(maxEntries = 14): {
  count: number;
  topFiles: Array<{ name: string; sizeBytes: number }>;
  summary: string;
} {
  if (!fs.existsSync(WORKSPACE_DIR)) {
    return { count: 0, topFiles: [], summary: 'vacío (0 archivos)' };
  }
  const items: Array<{ name: string; sizeBytes: number }> = [];
  const walk = (dir: string, prefix: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (items.length < 60) walk(full, rel);
      } else if (entry.isFile()) {
        try {
          items.push({ name: rel, sizeBytes: fs.statSync(full).size });
        } catch {
          // ignore unreadable entry
        }
      }
    }
  };
  try {
    walk(WORKSPACE_DIR, '');
  } catch {
    return { count: 0, topFiles: [], summary: 'no accesible' };
  }

  if (items.length === 0) {
    return { count: 0, topFiles: [], summary: 'vacío (0 archivos)' };
  }

  const topFiles = items.slice(0, maxEntries);
  const formatted = topFiles
    .map((f) => `${f.name} (${formatBytes(f.sizeBytes)})`)
    .join(', ');
  const extra = items.length > topFiles.length ? ` (+${items.length - topFiles.length} más)` : '';
  return {
    count: items.length,
    topFiles,
    summary: `${formatted}${extra}`,
  };
}

export function resolveYouTubeCookiesPath(): string | null {
  try {
    if (fs.existsSync(YT_COOKIES_FILE) && fs.statSync(YT_COOKIES_FILE).size > 20) {
      return YT_COOKIES_FILE;
    }
  } catch {
    // ignore fs errors
  }
  return null;
}

export function saveYouTubeCookies(netscapeContent: string): {
  saved: boolean;
  bytes: number;
  lines: number;
} {
  const clean = netscapeContent.trim();
  if (!clean || clean.length < 20) {
    throw new Error('El contenido de cookies está vacío o es demasiado corto.');
  }
  const hasNetscapeLines = clean
    .split(/\r?\n/)
    .some((line) => line.trim() && !line.trim().startsWith('#') && line.includes('\t'));
  if (!hasNetscapeLines) {
    throw new Error(
      'Formato inválido: pega cookies en formato Netscape cookies.txt (columnas separadas por tabulador).'
    );
  }
  fs.mkdirSync(AGENT_DATA_DIR, { recursive: true });
  fs.writeFileSync(YT_COOKIES_FILE, `${clean}\n`, { encoding: 'utf-8', mode: 0o600 });
  return {
    saved: true,
    bytes: Buffer.byteLength(clean, 'utf-8'),
    lines: clean.split(/\r?\n/).length,
  };
}

export function clearYouTubeCookies(): { cleared: boolean } {
  if (fs.existsSync(YT_COOKIES_FILE)) {
    fs.rmSync(YT_COOKIES_FILE, { force: true });
    return { cleared: true };
  }
  return { cleared: false };
}

function readOsPrettyNameSafe(): string {
  try {
    if (fs.existsSync('/etc/os-release')) {
      const parsed = parseOsReleaseContent(fs.readFileSync('/etc/os-release', 'utf-8'));
      if (parsed.prettyName) return parsed.prettyName;
    }
  } catch {
    // ignore
  }
  return `${os.platform()} ${os.release()}`;
}

function readProcessCommandsSafe(): string {
  try {
    return execFileSync('ps', ['-eo', 'comm,args'], {
      timeout: 700,
      encoding: 'utf-8',
      maxBuffer: 512 * 1024,
    });
  } catch {
    return '';
  }
}

export function collectHostSnapshot(): HostSnapshot {
  const ws = listWorkspaceSummary();
  const availableBinaries = HOST_BIN_CANDIDATES.filter((b) => findExecutableInPath(b));
  const osPrettyName = readOsPrettyNameSafe();
  const procText = readProcessCommandsSafe();
  const wmInfo = detectDesktopAndWindowManager({
    env: process.env,
    processListText: procText,
    platform: os.platform(),
  });
  const hostProgInfo = detectHostProgramsAndIde({
    env: process.env,
    processListText: procText,
    hasDockerEnv: fs.existsSync('/.dockerenv'),
    appName: 'Consola Agente',
  });
  const cpus = os.cpus();
  let username = 'node';
  try {
    username = os.userInfo().username;
  } catch {
    username = process.env.USER || 'node';
  }

  return {
    appName: 'Consola Agente',
    appFramework: 'React 19 + Vite + Express (puerto 3000)',
    port: 3000,
    projectRoot: PROJECT_ROOT,
    workspaceDir: WORKSPACE_DIR,
    hostname: os.hostname(),
    username,
    platform: `${os.platform()} ${os.release()}`,
    osPrettyName,
    arch: os.arch(),
    cpuModel: cpus[0]?.model?.trim() || `${os.arch()} CPU`,
    cpuCount: cpus.length,
    totalMemMb: Math.round(os.totalmem() / (1024 * 1024)),
    freeMemMb: Math.round(os.freemem() / (1024 * 1024)),
    nodeVersion: process.version,
    desktopEnvironment: wmInfo.desktopEnvironment,
    windowManager: wmInfo.windowManager,
    displayServer: wmInfo.displayServer,
    hostPrograms: hostProgInfo.detectedPrograms,
    containerOrCloud: hostProgInfo.containerOrCloud,
    hostResidenceSummary: hostProgInfo.summary,
    availableBinaries,
    ytCookiesConfigured: Boolean(resolveYouTubeCookiesPath()),
    workspaceFilesCount: ws.count,
    workspaceTopFiles: ws.topFiles,
    workspaceSummary: ws.summary,
    capturedAt: new Date().toISOString(),
  };
}

export function buildHostEmbodimentManifest(options?: {
  compact?: boolean;
  webBrief?: boolean;
}): string {
  const snap = collectHostSnapshot();

  if (options?.webBrief) {
    return [
      `RESIDENCIA DEL AGENTE (${snap.appName}):`,
      `- Aplicación y programas anfitriones: ${snap.hostResidenceSummary} | Proyecto: ${snap.projectRoot} | Carpeta de archivos: ./workspace`,
      `- Sistema operativo y entorno gráfico: ${snap.osPrettyName} (${snap.platform}, ${snap.arch}) | Gestor de ventanas: ${snap.windowManager} | Escritorio: ${snap.desktopEnvironment} | Servidor gráfico: ${snap.displayServer}`,
      `- Hardware del computador: Host "${snap.hostname}" (usuario: ${snap.username}), CPU ${snap.cpuModel} (${snap.cpuCount} hilos), RAM ${snap.freeMemMb}/${snap.totalMemMb} MB libres, binarios: ${snap.availableBinaries.join(', ')}.`,
      `- Archivos actuales en ./workspace: ${snap.workspaceSummary}.`,
    ].join('\n');
  }

  if (options?.compact) {
    return [
      `RESIDENCIA Y GOBIERNO DEL COMPUTADOR (${snap.appName}):`,
      `- Dónde resides: ${snap.hostResidenceSummary} (raíz ${snap.projectRoot}, archivos en ./workspace).`,
      `- Qué significa "aquí en el chat": el usuario te lee en ChatWorkspace.tsx. Escribir texto o enlaces Markdown NO muestra ni reproduce videos/audios. Para presentar un video/audio/imagen en el chat DEBES llamar a \`present_media_in_chat\` (con \`path\` en ./workspace o \`youtubeUrl\` si YouTube bloquea la descarga directa).`,
      `- SO y Gestor de ventanas: ${snap.osPrettyName} (${snap.platform}, ${snap.arch}) | Gestor de ventanas: ${snap.windowManager} | Escritorio: ${snap.desktopEnvironment} | Display: ${snap.displayServer}.`,
      `- Computador actual: Host "${snap.hostname}" (${snap.username}), CPU ${snap.cpuModel} (${snap.cpuCount} CPUs), RAM: ${snap.freeMemMb}/${snap.totalMemMb} MB libres. Binarios: ${snap.availableBinaries.join(', ')}. Cookies YouTube: ${snap.ytCookiesConfigured ? 'configuradas' : 'no configuradas'}.`,
      `- Archivos actuales en ./workspace: ${snap.workspaceSummary}.`,
      `- Gobierno del sistema: usa \`host_system_control\` para inspeccionar procesos/disco/entorno gráfico o ejecutar comandos reales en ${snap.projectRoot}, y \`app_list_source\`/\`app_read_source\`/\`app_patch_source\` para corregir la propia app en caliente.`,
    ].join('\n');
  }

  return [
    `MANIFEST DE RESIDENCIA, APLICACIÓN Y GOBIERNO DEL COMPUTADOR (${snap.appName}):`,
    `- Programa(s) y aplicación donde resides: ${snap.hostResidenceSummary}, escuchando en http://0.0.0.0:${snap.port}.`,
    `- Ruta raíz del proyecto: ${snap.projectRoot} (UI en src/components/ChatWorkspace.tsx y WorkspaceMediaPreview.tsx; backend en server.ts y server/*; carpeta de trabajo ./workspace = ${snap.workspaceDir}).`,
    `- Sistema operativo y entorno de escritorio/ventanas: ${snap.osPrettyName} (kernel ${snap.platform}, arch ${snap.arch}) | Gestor de ventanas: ${snap.windowManager} | Entorno de escritorio: ${snap.desktopEnvironment} | Servidor gráfico: ${snap.displayServer}.`,
    `- Semántica de "aquí en el chat": el usuario interactúa en la pestaña Chat. Escribir texto o enlaces Markdown NO reproduce medios. Para mostrar y reproducir video, audio o imagen directamente dentro de tu respuesta en el chat DEBES invocar \`present_media_in_chat\` (con \`path\` en ./workspace o \`youtubeUrl\` cuando un sitio como YouTube exija cookies en la IP del servidor), o una herramienta que devuelva \`mediaPaths\` verificados.`,
    `- Computador real que gobiernas: Host "${snap.hostname}" (usuario: ${snap.username}), CPU ${snap.cpuModel} (${snap.cpuCount} vCPUs), RAM: ${snap.freeMemMb} MB libres / ${snap.totalMemMb} MB totales, Node ${snap.nodeVersion}. Binarios disponibles: ${snap.availableBinaries.join(', ')}. Cookies YouTube: ${snap.ytCookiesConfigured ? 'activas (.agent-data/yt-cookies.txt)' : 'no configuradas'}.`,
    `- Inventario vivo en ./workspace: ${snap.workspaceSummary}.`,
    `- Capacidades de gobierno: \`host_system_control\` (inspeccionar sistema, SO, gestor de ventanas, procesos, puertos y ejecutar comandos reales en ${snap.projectRoot}), \`present_media_in_chat\` (incrustar reproductor local o YouTube real en el chat), \`repair_workspace_video\` (diagnosticar/transcodificar a H.264), \`mcp__drive_sys_mcp__download_media_url\` (descargar medios con verificación ffprobe), y \`app_list_source\`/\`app_read_source\`/\`app_patch_source\` (autocorregir código de la app en caliente con rollback TypeScript).`,
  ].join('\n');
}

const HOST_SECRET_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /(^|\s|\/)\.env(\.|$|\s)/i, reason: 'Acceso bloqueado a archivos .env con secretos' },
  { re: /\bGEMINI_API_KEY\b/i, reason: 'Lectura bloqueada de clave GEMINI_API_KEY' },
  { re: /\/etc\/shadow\b/i, reason: 'Acceso bloqueado a /etc/shadow' },
  { re: /\b(printenv|export\s+-p)\b|^\s*env\s*$/im, reason: 'Volcado completo de variables de entorno bloqueado' },
  { re: /yt-cookies\.txt/i, reason: 'Lectura directa de cookies privadas bloqueada' },
];

const HOST_DESTRUCTIVE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f[a-zA-Z]*\s+\/($|\s|\*)/i, reason: 'Comando destructivo sobre raíz del sistema' },
  { re: /\b(mkfs|dd\s+if=|shutdown|reboot|poweroff)\b/i, reason: 'Comando de sistema destructivo bloqueado' },
  { re: /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;/, reason: 'Fork bomb detectada' },
];

export async function executeHostSystemControl(params: {
  action?: 'inspect' | 'exec';
  command?: string;
  cwd?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  summary: string;
  output: string;
  payload: Record<string, unknown>;
}> {
  const action = params.action || (params.command?.trim() ? 'exec' : 'inspect');
  const snap = collectHostSnapshot();

  if (action === 'inspect' || !params.command?.trim()) {
    let procs = '';
    let disk = '';
    try {
      const [pRes, dRes] = await Promise.all([
        execFileAsync('ps', ['-eo', 'pid,comm,%cpu,%mem', '--sort=-%mem'], { timeout: 4000 }),
        execFileAsync('df', ['-h', PROJECT_ROOT], { timeout: 4000 }),
      ]);
      procs = pRes.stdout.trim().split('\n').slice(0, 12).join('\n');
      disk = dRes.stdout.trim();
    } catch {
      // ignore if restricted
    }

    const payload = {
      ...snap,
      processes: procs,
      disk,
    };

    return {
      ok: true,
      summary: `Sistema inspeccionado: ${snap.platform}, RAM ${snap.freeMemMb}/${snap.totalMemMb} MB`,
      output: JSON.stringify(payload, null, 2),
      payload,
    };
  }

  const command = params.command.trim();
  for (const rule of [...HOST_SECRET_PATTERNS, ...HOST_DESTRUCTIVE_PATTERNS]) {
    if (rule.re.test(command)) {
      return {
        ok: false,
        summary: `Comando bloqueado: ${rule.reason}`,
        output: `Seguridad de host: ${rule.reason}.`,
        payload: { ok: false, blocked: true, reason: rule.reason },
      };
    }
  }

  const requestedCwd = (params.cwd || '').trim();
  const targetCwd = requestedCwd
    ? path.resolve(PROJECT_ROOT, requestedCwd.replace(/^\/+/, ''))
    : PROJECT_ROOT;

  if (
    targetCwd !== PROJECT_ROOT &&
    !targetCwd.startsWith(PROJECT_ROOT + path.sep)
  ) {
    return {
      ok: false,
      summary: 'Directorio fuera del proyecto',
      output: `Solo se permite ejecutar dentro de ${PROJECT_ROOT}.`,
      payload: { ok: false, error: 'cwd outside project root' },
    };
  }

  const timeoutMs = Math.min(Math.max(params.timeoutMs ?? 30000, 1000), 90000);
  const startedAt = Date.now();
  try {
    const { stdout, stderr } = await execFileAsync('/bin/bash', ['-lc', command], {
      cwd: targetCwd,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
      env: {
        ...process.env,
        GEMINI_API_KEY: '',
      },
    });
    const durationMs = Date.now() - startedAt;
    const combined = [
      `$ ${command}`,
      stdout.trim(),
      stderr.trim() ? `[stderr]\n${stderr.trim()}` : '',
      `[exitCode: 0 · ${durationMs} ms · cwd: ${targetCwd}]`,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      ok: true,
      summary: `Host exec exit 0 (${durationMs} ms)`,
      output: combined.slice(0, 12000),
      payload: {
        ok: true,
        exitCode: 0,
        cwd: targetCwd,
        durationMs,
        stdout: stdout.slice(0, 6000),
        stderr: stderr.slice(0, 2000),
      },
    };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
    const exitCode = typeof e.code === 'number' ? e.code : 1;
    const combined = [
      `$ ${command}`,
      e.stdout?.trim() || '',
      e.stderr?.trim() ? `[stderr]\n${e.stderr.trim()}` : e.message || '',
      `[exitCode: ${exitCode} · ${durationMs} ms · cwd: ${targetCwd}]`,
    ]
      .filter(Boolean)
      .join('\n');

    return {
      ok: false,
      summary: `Host exec exit ${exitCode} (${durationMs} ms)`,
      output: combined.slice(0, 12000),
      payload: {
        ok: false,
        exitCode,
        cwd: targetCwd,
        durationMs,
        stdout: (e.stdout || '').slice(0, 4000),
        stderr: (e.stderr || e.message || '').slice(0, 4000),
      },
    };
  }
}

export function extractYouTubeVideoId(input: string): string | null {
  const raw = input.trim();
  if (!raw) return null;
  if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) {
    return raw;
  }
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'youtu.be') {
      const seg = parsed.pathname.split('/').filter(Boolean)[0] || '';
      return /^[a-zA-Z0-9_-]{11}$/.test(seg) ? seg : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com') {
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) {
        return v;
      }
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'live' || parts[0] === 'v')
      ) {
        return /^[a-zA-Z0-9_-]{11}$/.test(parts[1]) ? parts[1] : null;
      }
    }
  } catch {
    const match = raw.match(/(?:v=|youtu\.be\/|embed\/|shorts\/)([a-zA-Z0-9_-]{11})/);
    if (match?.[1]) return match[1];
  }
  return null;
}

export async function fetchYouTubeOEmbedMetadata(youtubeUrl: string): Promise<{
  title?: string;
  authorName?: string;
}> {
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(youtubeUrl)}&format=json`;
    const res = await fetch(oembedUrl, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return {};
    const data = (await res.json()) as { title?: string; author_name?: string };
    return {
      title: typeof data.title === 'string' ? data.title : undefined,
      authorName: typeof data.author_name === 'string' ? data.author_name : undefined,
    };
  } catch {
    return {};
  }
}

export interface OsReleaseInfo {
  prettyName: string;
  id: string;
  versionId: string;
  distroLike: string;
}

export interface DesktopAndWmInfo {
  desktopEnvironment: string;
  windowManager: string;
  displayServer: string;
  isHeadless: boolean;
}

export interface HostProgramResidenceInfo {
  primaryHostApp: string;
  detectedPrograms: string[];
  containerOrCloud: string | null;
  summary: string;
}

export function parseOsReleaseContent(content: string): OsReleaseInfo {
  const map: Record<string, string> = {};
  for (const rawLine of (content || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    map[key] = val;
  }

  return {
    prettyName: map.PRETTY_NAME || map.NAME || '',
    id: (map.ID || '').toLowerCase(),
    versionId: map.VERSION_ID || '',
    distroLike: (map.ID_LIKE || '').toLowerCase(),
  };
}

const KNOWN_WINDOW_MANAGERS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bi3(?:-with-shmlog|bar)?\b/i, label: 'i3' },
  { pattern: /\bsway\b/i, label: 'Sway' },
  { pattern: /\bhyprland\b/i, label: 'Hyprland' },
  { pattern: /\bmuffin\b/i, label: 'Muffin (Cinnamon)' },
  { pattern: /\bcinnamon\b/i, label: 'Cinnamon' },
  { pattern: /\bxfwm4\b/i, label: 'Xfwm4 (XFCE)' },
  { pattern: /\bopenbox\b/i, label: 'Openbox' },
  { pattern: /\bbspwm\b/i, label: 'bspwm' },
  { pattern: /\bawesome\b/i, label: 'awesomeWM' },
  { pattern: /\bdwm\b/i, label: 'dwm' },
  { pattern: /\bxmonad\b/i, label: 'xmonad' },
  { pattern: /\bqtile\b/i, label: 'Qtile' },
  { pattern: /\bmutter\b/i, label: 'Mutter (GNOME)' },
  { pattern: /\bgnome-shell\b/i, label: 'GNOME Shell' },
  { pattern: /\bkwin(?:_x11|_wayland)?\b/i, label: 'KWin (KDE Plasma)' },
  { pattern: /\bmarco\b/i, label: 'Marco (MATE)' },
  { pattern: /\bfluxbox\b/i, label: 'Fluxbox' },
  { pattern: /\blabwc\b/i, label: 'labwc' },
  { pattern: /\bweston\b/i, label: 'Weston' },
];

export function detectDesktopAndWindowManager(params: {
  env: Record<string, string | undefined>;
  processListText?: string;
  platform: string;
}): DesktopAndWmInfo {
  const { env, processListText = '', platform } = params;
  const platLower = platform.toLowerCase();

  if (platLower.startsWith('win')) {
    return {
      desktopEnvironment: 'Windows Shell (Explorer)',
      windowManager: 'Desktop Window Manager (DWM)',
      displayServer: 'Windows Display',
      isHeadless: false,
    };
  }
  if (platLower === 'darwin') {
    return {
      desktopEnvironment: 'macOS Aqua',
      windowManager: 'Quartz Compositor (WindowServer)',
      displayServer: 'Quartz / CoreGraphics',
      isHeadless: false,
    };
  }

  const xdgCurrent = (env.XDG_CURRENT_DESKTOP || '').trim();
  const desktopSession = (env.DESKTOP_SESSION || '').trim();
  const gdmSession = (env.GDMSESSION || '').trim();
  const xdgType = (env.XDG_SESSION_TYPE || '').trim().toLowerCase();
  const waylandDisplay = (env.WAYLAND_DISPLAY || '').trim();
  const x11Display = (env.DISPLAY || '').trim();
  const hasI3Sock = Boolean((env.I3SOCK || '').trim());
  const hasSwaySock = Boolean((env.SWAYSOCK || '').trim());
  const hasHyprSig = Boolean((env.HYPRLAND_INSTANCE_SIGNATURE || '').trim());

  const procWmMatches: string[] = [];
  for (const wm of KNOWN_WINDOW_MANAGERS) {
    if (wm.pattern.test(processListText)) {
      procWmMatches.push(wm.label);
    }
  }
  if (hasI3Sock && !procWmMatches.includes('i3')) procWmMatches.unshift('i3');
  if (hasSwaySock && !procWmMatches.includes('Sway')) procWmMatches.unshift('Sway');
  if (hasHyprSig && !procWmMatches.includes('Hyprland')) procWmMatches.unshift('Hyprland');

  const displayServer = waylandDisplay || xdgType === 'wayland'
    ? `Wayland${waylandDisplay ? ` (${waylandDisplay})` : ''}`
    : x11Display || xdgType === 'x11'
      ? `X11${x11Display ? ` (${x11Display})` : ''}`
      : 'Headless / sin servidor gráfico activo';

  const desktopEnv =
    xdgCurrent ||
    desktopSession ||
    gdmSession ||
    (procWmMatches.length > 0 ? procWmMatches[0] : 'Sin entorno de escritorio gráfico (headless/CLI)');

  const windowManager =
    procWmMatches.length > 0
      ? Array.from(new Set(procWmMatches)).join(', ')
      : xdgCurrent || desktopSession
        ? `Gestor integrado de ${xdgCurrent || desktopSession}`
        : 'Ninguno activo (sesión headless/servidor)';

  const isHeadless =
    !waylandDisplay &&
    !x11Display &&
    !xdgCurrent &&
    !desktopSession &&
    procWmMatches.length === 0;

  return {
    desktopEnvironment: desktopEnv,
    windowManager,
    displayServer,
    isHeadless,
  };
}

const HOST_IDE_PROGRAM_DETECTORS: Array<{
  label: string;
  envKeys?: string[];
  envMatch?: Array<{ key: string; re: RegExp }>;
  procRe?: RegExp;
}> = [
  {
    label: 'OpenCode',
    envKeys: ['OPENCODE', 'OPENCODE_SESSION_ID', 'OPENCODE_SERVER_URL', 'OPENCODE_PID'],
    procRe: /\bopencode\b/i,
  },
  {
    label: 'Cline',
    envKeys: ['CLINE', 'CLINE_TASK_ID', 'CLINE_ACTIVE'],
    procRe: /\bcline\b/i,
  },
  {
    label: 'Visual Studio Code',
    envKeys: ['VSCODE_PID', 'VSCODE_IPC_HOOK', 'VSCODE_IPC_HOOK_CLI', 'VSCODE_GIT_ASKPASS_NODE'],
    envMatch: [{ key: 'TERM_PROGRAM', re: /^vscode$/i }],
    procRe: /(?:^|\/)(?:code|code-insiders|codium)(?:\s|$)/im,
  },
  {
    label: 'Cursor',
    envKeys: ['CURSOR_TRACE_ID', 'CURSOR_CLI'],
    envMatch: [{ key: 'TERM_PROGRAM', re: /cursor/i }],
    procRe: /\bcursor\b/i,
  },
  {
    label: 'Windsurf',
    envKeys: ['WINDSURF_PID'],
    procRe: /\bwindsurf\b/i,
  },
  {
    label: 'Claude Code',
    envKeys: ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'],
    procRe: /\bclaude\b/i,
  },
  {
    label: 'Antigravity',
    envKeys: ['ANTIGRAVITY_AGENT', 'ANTIGRAVITY_SESSION'],
    procRe: /\bantigravity\b/i,
  },
  {
    label: 'Zed',
    envKeys: ['ZED_TERM'],
    procRe: /\bzed\b/i,
  },
  {
    label: 'Neovim / Vim',
    envKeys: ['NVIM', 'NVIM_LISTEN_ADDRESS', 'VIMRUNTIME'],
    procRe: /\b(?:nvim|vim)\b/i,
  },
  {
    label: 'Tmux',
    envKeys: ['TMUX'],
    procRe: /\btmux\b/i,
  },
  {
    label: 'Kitty / Alacritty / GNOME Terminal',
    envKeys: ['KITTY_WINDOW_ID', 'ALACRITTY_SOCKET', 'ALACRITTY_WINDOW_ID', 'GNOME_TERMINAL_SERVICE'],
    envMatch: [{ key: 'TERM_PROGRAM', re: /kitty|alacritty|wezterm|iterm|gnome/i }],
    procRe: /\b(?:kitty|alacritty|wezterm|gnome-terminal)\b/i,
  },
];

export function detectHostProgramsAndIde(params: {
  env: Record<string, string | undefined>;
  processListText?: string;
  hasDockerEnv?: boolean;
  appName?: string;
}): HostProgramResidenceInfo {
  const { env, processListText = '', hasDockerEnv = false, appName = 'Consola Agente' } = params;
  const detected: string[] = [];

  for (const detector of HOST_IDE_PROGRAM_DETECTORS) {
    let matched = false;
    if (detector.envKeys?.some((k) => Boolean((env[k] || '').trim()))) {
      matched = true;
    }
    if (!matched && detector.envMatch?.some((m) => m.re.test((env[m.key] || '').trim()))) {
      matched = true;
    }
    if (!matched && detector.procRe && detector.procRe.test(processListText)) {
      matched = true;
    }
    if (matched) {
      detected.push(detector.label);
    }
  }

  let containerOrCloud: string | null = null;
  if (env.K_SERVICE || env.CLOUD_RUN_JOB) {
    containerOrCloud = `Google Cloud Run (${env.K_SERVICE || env.CLOUD_RUN_JOB})`;
  } else if (hasDockerEnv || env.container) {
    containerOrCloud = `Contenedor Linux (${env.container || 'Docker/OCI'})`;
  } else if (env.WSL_DISTRO_NAME) {
    containerOrCloud = `WSL (${env.WSL_DISTRO_NAME})`;
  }

  const primaryHostApp = `${appName} (React 19 + Vite + Express :3000)`;
  const parts = [primaryHostApp];
  if (detected.length > 0) {
    parts.push(`IDE/Agentes/Terminal detectados: ${detected.join(', ')}`);
  } else {
    parts.push('Sin IDE externo adjunto en el árbol de procesos actual');
  }
  if (containerOrCloud) {
    parts.push(`Runtime: ${containerOrCloud}`);
  }

  return {
    primaryHostApp,
    detectedPrograms: detected,
    containerOrCloud,
    summary: parts.join(' | '),
  };
}

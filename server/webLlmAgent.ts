import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RoleSandboxPolicy } from '../src/lib/cognitiveHarness';
import { resolveDefaultWebConfigForModel } from '../src/lib/labEngine';
import {
  buildWebFailureEscalationPrompt,
  buildWebRetryStrategies,
  type WebExecutionStrategy,
} from '../src/lib/strategyAdjuster';
import {
  detectWebPageBlockOrLogin,
  normalizeWebLlmUrl,
  parseComputerGovernanceActions,
  scoreInteractiveTargetForDescription,
  type WebInteractiveCandidate,
} from '../src/lib/webLlmUtils';
import type {
  ChatMessage,
  ToolExecutionTrace,
  WebLlmConfig,
} from '../src/types';
import {
  buildToolDeclarations,
  classifyToolCategory,
  executeToolCall,
  runGeminiAgentTurn,
  type AgentEvent,
} from './geminiAgent';
import { buildHostEmbodimentManifest } from './hostEmbodiment';
import { runLocalAgentTurn } from './localAgent';
import { getInstalledLocalModelId, getLocalLlmStatus } from './localLlm';
import { enterAgentRun, leaveAgentRun } from './memoryGraph';
import { AGENT_DATA_DIR, WORKSPACE_DIR } from './storage';

const require = createRequire(import.meta.url);

export const WEB_COOKIES_FILE = path.join(AGENT_DATA_DIR, 'web-llm-cookies.json');
export const WEB_CAPTURES_SUBDIR = 'web_llm_captures';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

interface StoredBrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
}

interface PlaywrightBrowserTypeLike {
  launch: (opts: Record<string, unknown>) => Promise<PlaywrightBrowserLike>;
  executablePath?: () => string;
}

interface PlaywrightModuleLike {
  chromium: PlaywrightBrowserTypeLike;
  firefox?: PlaywrightBrowserTypeLike;
}

interface PlaywrightBrowserLike {
  newContext: (opts?: Record<string, unknown>) => Promise<PlaywrightContextLike>;
  close: () => Promise<void>;
}

interface PlaywrightContextLike {
  addCookies: (cookies: StoredBrowserCookie[]) => Promise<void>;
  addInitScript?: <A = undefined>(script: (arg: A) => void, arg?: A) => Promise<void>;
  newPage: () => Promise<PlaywrightPageLike>;
  close?: () => Promise<void>;
}

interface PlaywrightPageLike {
  goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
  url: () => string;
  title: () => Promise<string>;
  waitForTimeout: (ms: number) => Promise<void>;
  waitForLoadState: (state: string, opts?: Record<string, unknown>) => Promise<void>;
  screenshot: (opts: Record<string, unknown>) => Promise<Buffer>;
  evaluate: <T, A = undefined>(fn: (arg: A) => T, arg?: A) => Promise<T>;
  locator: (selector: string) => PlaywrightLocatorLike;
  keyboard: {
    press: (key: string) => Promise<void>;
    type?: (text: string, opts?: Record<string, unknown>) => Promise<void>;
  };
  mouse?: {
    move: (x: number, y: number, opts?: Record<string, unknown>) => Promise<void>;
  };
}

interface PlaywrightLocatorLike {
  count: () => Promise<number>;
  nth: (i: number) => PlaywrightLocatorLike;
  first: () => PlaywrightLocatorLike;
  isVisible: () => Promise<boolean>;
  scrollIntoViewIfNeeded: () => Promise<void>;
  boundingBox?: () => Promise<{ x: number; y: number; width: number; height: number } | null>;
  click: (opts?: Record<string, unknown>) => Promise<void>;
  fill: (value: string) => Promise<void>;
  type: (value: string, opts?: Record<string, unknown>) => Promise<void>;
  innerText: () => Promise<string>;
  evaluate: <T>(fn: (el: Element) => T) => Promise<T>;
}

export function loadPlaywright(): PlaywrightModuleLike {
  const candidates = [
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
  ];
  for (const modPath of candidates) {
    try {
      const mod = require(modPath) as PlaywrightModuleLike;
      if (typeof mod?.chromium?.launch === 'function') {
        return mod;
      }
    } catch {
      // try next candidate
    }
  }
  throw new Error(
    'No se encontró Playwright Chromium en el servidor para ejecutar modelos Vía Web.'
  );
}

function randomBetween(min: number, max: number): number {
  return Math.floor(min + Math.random() * Math.max(1, max - min + 1));
}

function isLocalhostTarget(urlStr: string): boolean {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '0.0.0.0';
  } catch {
    return false;
  }
}

function findBinaryOnPath(candidates: string[]): string | undefined {
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const bin of candidates) {
    if (bin.startsWith('/')) {
      if (fs.existsSync(bin)) return bin;
      continue;
    }
    for (const dir of pathDirs) {
      const full = path.join(dir, bin);
      if (fs.existsSync(full)) return full;
    }
  }
  return undefined;
}

export interface AvailableWebBrowsersReport {
  chromium: { available: boolean; executablePath?: string; source: 'playwright' | 'system' | 'missing' };
  firefox: { available: boolean; executablePath?: string; source: 'playwright' | 'system' | 'missing' };
}

function findMsPlaywrightBinary(kind: 'chromium' | 'firefox'): string | undefined {
  const roots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    '/ms-playwright',
    path.join(process.env.HOME || '/root', '.cache/ms-playwright'),
  ].filter((v): v is string => Boolean(v && v.trim()));

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    if (kind === 'chromium') {
      const directShell = path.join(
        root,
        'chrome-headless-shell-linux64',
        'chrome-headless-shell'
      );
      if (fs.existsSync(directShell)) return directShell;
    }
    try {
      const entries = fs.readdirSync(root);
      for (const entry of entries) {
        if (kind === 'chromium') {
          const c1 = path.join(root, entry, 'chrome-linux', 'chrome');
          const c2 = path.join(root, entry, 'chrome-linux64', 'chrome');
          const c3 = path.join(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell');
          for (const candidate of [c1, c2, c3]) {
            if (fs.existsSync(candidate)) return candidate;
          }
        } else if (entry.startsWith('firefox')) {
          const f1 = path.join(root, entry, 'firefox', 'firefox');
          if (fs.existsSync(f1)) return f1;
        }
      }
    } catch {
      // ignore unreadable browser dir
    }
  }
  return undefined;
}

export function getAvailableWebBrowsers(): AvailableWebBrowsersReport {
  let pw: PlaywrightModuleLike | null = null;
  try {
    pw = loadPlaywright();
  } catch {
    pw = null;
  }

  let chromiumPath: string | undefined;
  let chromiumSource: 'playwright' | 'system' | 'missing' = 'missing';
  try {
    const pwChrom = pw?.chromium?.executablePath?.();
    if (pwChrom && fs.existsSync(pwChrom)) {
      chromiumPath = pwChrom;
      chromiumSource = 'playwright';
    }
  } catch {
    // ignore
  }
  if (!chromiumPath) {
    const msChrom = findMsPlaywrightBinary('chromium');
    if (msChrom) {
      chromiumPath = msChrom;
      chromiumSource = 'playwright';
    }
  }
  if (!chromiumPath) {
    const sysChrom = findBinaryOnPath(['chromium', 'chromium-browser', 'google-chrome', '/usr/bin/chromium']);
    if (sysChrom) {
      chromiumPath = sysChrom;
      chromiumSource = 'system';
    }
  }

  let firefoxPath: string | undefined;
  let firefoxSource: 'playwright' | 'system' | 'missing' = 'missing';
  try {
    const pwFf = pw?.firefox?.executablePath?.();
    if (pwFf && fs.existsSync(pwFf)) {
      firefoxPath = pwFf;
      firefoxSource = 'playwright';
    }
  } catch {
    // ignore
  }
  if (!firefoxPath) {
    const msFf = findMsPlaywrightBinary('firefox');
    if (msFf) {
      firefoxPath = msFf;
      firefoxSource = 'playwright';
    }
  }
  if (!firefoxPath) {
    const sysFf = findBinaryOnPath(['firefox', 'firefox-esr', '/usr/bin/firefox', '/usr/bin/firefox-esr']);
    if (sysFf) {
      firefoxPath = sysFf;
      firefoxSource = 'system';
    }
  }

  return {
    chromium: { available: Boolean(chromiumPath), executablePath: chromiumPath, source: chromiumSource },
    firefox: { available: Boolean(firefoxPath), executablePath: firefoxPath, source: firefoxSource },
  };
}

export async function installPlaywrightFirefox(): Promise<{
  ok: boolean;
  message: string;
  browsers: AvailableWebBrowsersReport;
}> {
  try {
    const { stdout, stderr } = await execFileAsync(
      'npx',
      ['--yes', 'playwright', 'install', 'firefox'],
      { timeout: 180000 }
    );
    const browsers = getAvailableWebBrowsers();
    return {
      ok: browsers.firefox.available,
      message: browsers.firefox.available
        ? `Firefox para Playwright listo en ${browsers.firefox.executablePath}`
        : `Instalación finalizada sin binario detectable. ${String(stderr || stdout).slice(0, 200)}`,
      browsers,
    };
  } catch (err) {
    return {
      ok: false,
      message: `No se pudo instalar Firefox Playwright: ${err instanceof Error ? err.message : String(err)}`,
      browsers: getAvailableWebBrowsers(),
    };
  }
}

export async function applyHumanStealthInitScript(
  context: PlaywrightContextLike,
  engine: 'chromium' | 'firefox'
): Promise<void> {
  if (typeof context.addInitScript !== 'function') return;
  await context
    .addInitScript<boolean>(
      (isFf) => {
        try {
          Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
          Object.defineProperty(navigator, 'languages', {
            get: () => ['es-ES', 'es', 'en-US', 'en'],
          });
          Object.defineProperty(navigator, 'platform', {
            get: () => 'Linux x86_64',
          });
          if (!isFf) {
            if (!(window as unknown as Record<string, unknown>).chrome) {
              (window as unknown as Record<string, unknown>).chrome = {
                runtime: {},
                loadTimes: () => ({}),
                csi: () => ({}),
              };
            }
            Object.defineProperty(navigator, 'plugins', {
              get: () => [
                { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer' },
                { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai' },
                { name: 'Native Client', filename: 'internal-nacl-plugin' },
              ],
            });
          }
        } catch {
          // ignore immutable browser properties
        }
      },
      engine === 'firefox'
    )
    .catch(() => undefined);
}

async function waitForHumanPageReady(
  page: PlaywrightPageLike,
  options: { extraSettleMs: number; isLocalhost: boolean; onStatus?: (msg: string) => void }
): Promise<void> {
  await page.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: options.isLocalhost ? 1500 : 6500 }).catch(() => undefined);

  const pollInterval = options.isLocalhost ? 80 : 420;
  const maxReadyPolls = options.isLocalhost ? 3 : 8;
  let lastLen = -1;
  let stableCount = 0;

  for (let i = 0; i < maxReadyPolls; i += 1) {
    const snap = await page
      .evaluate(() => ({
        ready: document.readyState,
        len: (document.body?.innerText || '').trim().length,
      }))
      .catch(() => ({ ready: 'complete', len: 0 }));

    if (snap.ready === 'complete' && snap.len === lastLen && (snap.len > 0 || i >= 2)) {
      stableCount += 1;
      if (stableCount >= 2) break;
    } else {
      stableCount = 0;
    }
    lastLen = snap.len;
    await page.waitForTimeout(pollInterval);
  }

  // Human reading/orientation pause once page finishes settling
  const settlePause = options.isLocalhost
    ? Math.min(options.extraSettleMs, 180)
    : randomBetween(options.extraSettleMs, options.extraSettleMs + 750);
  if (settlePause > 0) {
    options.onStatus?.(`Esperando estabilización visual de la página (${settlePause} ms)...`);
    await page.waitForTimeout(settlePause);
  }
}

async function humanScrollAndClick(
  page: PlaywrightPageLike,
  locator: PlaywrightLocatorLike,
  isLocalhost: boolean
): Promise<void> {
  await locator.scrollIntoViewIfNeeded().catch(() => undefined);
  await page.waitForTimeout(isLocalhost ? 60 : randomBetween(180, 380));

  if (typeof locator.boundingBox === 'function' && page.mouse) {
    const box = await locator.boundingBox().catch(() => null);
    if (box && box.width > 2 && box.height > 2) {
      const targetX = box.x + box.width * (0.35 + Math.random() * 0.3);
      const targetY = box.y + box.height * (0.35 + Math.random() * 0.3);
      await page.mouse
        .move(targetX, targetY, { steps: isLocalhost ? 3 : randomBetween(8, 16) })
        .catch(() => undefined);
      await page.waitForTimeout(isLocalhost ? 40 : randomBetween(140, 290));
    }
  }

  await locator.click({ timeout: 5000 });
}

async function typeLikeHuman(
  page: PlaywrightPageLike,
  locator: PlaywrightLocatorLike,
  text: string,
  isLocalhost: boolean
): Promise<void> {
  await humanScrollAndClick(page, locator, isLocalhost);
  await page.waitForTimeout(isLocalhost ? 50 : randomBetween(320, 650));

  if (isLocalhost) {
    // Fast but real keystroke simulation for local loopback tests
    await locator.type(text, { delay: 3 }).catch(async () => {
      await locator.fill(text);
    });
    await page.waitForTimeout(90);
    return;
  }

  // Real human cadence on external web pages: slow keystrokes with subtle bursts & natural pauses
  const isLong = text.length > 220;
  const minDelay = isLong ? 20 : 52;
  const maxDelay = isLong ? 46 : 118;

  try {
    // Type in small human phrases (8-22 chars) so variable rhythm feels authentic & avoids timeout
    let cursor = 0;
    while (cursor < text.length) {
      const chunkLen = randomBetween(4, 16);
      const chunk = text.slice(cursor, cursor + chunkLen);
      cursor += chunk.length;

      const perKeyDelay = randomBetween(minDelay, maxDelay);
      await locator.type(chunk, { delay: perKeyDelay });

      const lastChar = chunk[chunk.length - 1] || '';
      if (lastChar === '.' || lastChar === '\n' || lastChar === '?' || lastChar === '!') {
        await page.waitForTimeout(randomBetween(220, 480));
      } else if (lastChar === ',' || lastChar === ' ') {
        await page.waitForTimeout(randomBetween(60, 150));
      } else {
        await page.waitForTimeout(randomBetween(25, 85));
      }
    }
  } catch {
    await locator.fill(text);
  }

  // Human pause after finishing typing before clicking Send / pressing Enter
  await page.waitForTimeout(randomBetween(520, 980));
}

export function parseCookiesInputToPlaywright(raw: string): StoredBrowserCookie[] {
  const clean = (raw || '').trim();
  if (!clean) {
    throw new Error('El contenido de cookies web está vacío.');
  }

  if (clean.startsWith('[') || clean.startsWith('{')) {
    const parsed = JSON.parse(clean);
    const list = Array.isArray(parsed)
      ? parsed
      : Array.isArray((parsed as { cookies?: unknown }).cookies)
        ? ((parsed as { cookies: unknown[] }).cookies)
        : [parsed];
    const cookies: StoredBrowserCookie[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const name = typeof obj.name === 'string' ? obj.name : '';
      const value = typeof obj.value === 'string' ? obj.value : '';
      const domain = typeof obj.domain === 'string' ? obj.domain : '';
      if (!name || !domain) continue;
      cookies.push({
        name,
        value,
        domain,
        path: typeof obj.path === 'string' && obj.path ? obj.path : '/',
        httpOnly: typeof obj.httpOnly === 'boolean' ? obj.httpOnly : false,
        secure: typeof obj.secure === 'boolean' ? obj.secure : true,
        ...(typeof obj.expirationDate === 'number'
          ? { expires: Math.floor(obj.expirationDate) }
          : typeof obj.expires === 'number'
            ? { expires: Math.floor(obj.expires) }
            : {}),
      });
    }
    if (cookies.length === 0) {
      throw new Error('JSON válido, pero no contiene cookies con name y domain.');
    }
    return cookies;
  }

  const cookies: StoredBrowserCookie[] = [];
  for (const line of clean.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const cols = trimmed.split('\t');
    if (cols.length < 7) continue;
    const [domain, , cPath, secureStr, expStr, name, ...rest] = cols;
    const value = rest.join('\t');
    if (!domain || !name) continue;
    const expiresNum = Number(expStr);
    cookies.push({
      name,
      value,
      domain,
      path: cPath || '/',
      secure: secureStr.toUpperCase() === 'TRUE',
      ...(Number.isFinite(expiresNum) && expiresNum > 0 ? { expires: expiresNum } : {}),
    });
  }

  if (cookies.length === 0) {
    throw new Error(
      'Formato inválido: pega cookies en JSON (EditThisCookie/Cookie-Editor) o en formato Netscape cookies.txt.'
    );
  }
  return cookies;
}

export function getWebLlmCookiesStatus(): {
  configured: boolean;
  count: number;
  domains: string[];
} {
  try {
    if (!fs.existsSync(WEB_COOKIES_FILE)) {
      return { configured: false, count: 0, domains: [] };
    }
    const raw = JSON.parse(fs.readFileSync(WEB_COOKIES_FILE, 'utf-8')) as StoredBrowserCookie[];
    if (!Array.isArray(raw) || raw.length === 0) {
      return { configured: false, count: 0, domains: [] };
    }
    const domains = Array.from(
      new Set(raw.map((c) => c.domain.replace(/^\./, '')).filter(Boolean))
    ).slice(0, 12);
    return { configured: true, count: raw.length, domains };
  } catch {
    return { configured: false, count: 0, domains: [] };
  }
}

export function saveWebLlmCookies(raw: string): {
  saved: boolean;
  count: number;
  domains: string[];
} {
  const cookies = parseCookiesInputToPlaywright(raw);
  fs.mkdirSync(AGENT_DATA_DIR, { recursive: true });
  fs.writeFileSync(WEB_COOKIES_FILE, JSON.stringify(cookies, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
  const status = getWebLlmCookiesStatus();
  return { saved: true, count: status.count, domains: status.domains };
}

export function clearWebLlmCookies(): { cleared: boolean } {
  if (fs.existsSync(WEB_COOKIES_FILE)) {
    fs.rmSync(WEB_COOKIES_FILE, { force: true });
    return { cleared: true };
  }
  return { cleared: false };
}

export function loadStoredWebCookies(): StoredBrowserCookie[] {
  try {
    if (!fs.existsSync(WEB_COOKIES_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(WEB_COOKIES_FILE, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as StoredBrowserCookie[]) : [];
  } catch {
    return [];
  }
}

async function dismissCommonConsentDialogs(
  page: PlaywrightPageLike,
  isLocalhost: boolean
): Promise<void> {
  const selectors = [
    'button:has-text("Aceptar todo")',
    'button:has-text("Accept all")',
    'button:has-text("Aceptar")',
    'button:has-text("I agree")',
    'button:has-text("Rechazar todo")',
    'button:has-text("Reject all")',
    'button:has-text("Stay logged out")',
    'button:has-text("Seguir sin iniciar sesión")',
  ];
  for (const sel of selectors) {
    try {
      const loc = page.locator(sel).first();
      if ((await page.locator(sel).count()) > 0 && (await loc.isVisible())) {
        await humanScrollAndClick(page, loc, isLocalhost);
        await page.waitForTimeout(isLocalhost ? 120 : randomBetween(550, 950));
        break;
      }
    } catch {
      // best effort
    }
  }
}

async function findVisibleComposerLocator(
  page: PlaywrightPageLike
): Promise<{ selector: string; locator: PlaywrightLocatorLike } | null> {
  const selectors = [
    'textarea[name="q"]',
    'textarea#prompt-textarea',
    'textarea[placeholder]',
    'textarea',
    'div[role="textbox"][contenteditable="true"]',
    '[role="textbox"]',
    '[contenteditable="true"]',
    'input[name="q"]',
    'input[type="search"]',
    'input[type="text"]',
  ];

  for (const sel of selectors) {
    try {
      const list = page.locator(sel);
      const count = await list.count();
      for (let i = 0; i < Math.min(count, 6); i += 1) {
        const item = list.nth(i);
        if (await item.isVisible()) {
          return { selector: sel, locator: item };
        }
      }
    } catch {
      // continue scanning
    }
  }
  return null;
}

export async function collectInteractiveCandidates(
  page: PlaywrightPageLike
): Promise<WebInteractiveCandidate[]> {
  return page.evaluate(() => {
    const els = Array.from(
      document.querySelectorAll(
        'button, a, [role="tab"], [role="button"], [role="menuitem"], input[type="button"], input[type="submit"]'
      )
    );
    const results: WebInteractiveCandidate[] = [];
    els.forEach((el, idx) => {
      const htmlEl = el as HTMLElement;
      const rect = htmlEl.getBoundingClientRect();
      const style = window.getComputedStyle(htmlEl);
      if (
        rect.width < 4 ||
        rect.height < 4 ||
        style.display === 'none' ||
        style.visibility === 'hidden'
      ) {
        return;
      }
      el.setAttribute('data-agent-web-idx', String(idx));
      results.push({
        index: idx,
        tag: el.tagName.toLowerCase(),
        role: el.getAttribute('role') || '',
        text: (htmlEl.innerText || htmlEl.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 140),
        ariaLabel: (el.getAttribute('aria-label') || '').trim().slice(0, 120),
        title: (el.getAttribute('title') || '').trim().slice(0, 120),
        href: (el.getAttribute('href') || '').trim().slice(0, 220),
        placeholder: (el.getAttribute('placeholder') || '').trim().slice(0, 80),
      });
    });
    return results.slice(0, 140);
  });
}

async function readCandidateResponseText(page: PlaywrightPageLike): Promise<string> {
  return page.evaluate(() => {
    const specificSelectors = [
      '[data-message-author-role="assistant"]',
      'model-response',
      '.model-response-text',
      '[data-testid="conversation-turn"] article',
      '[data-testid="ai-response"]',
      '[data-ai-response]',
      '#ai-response',
      '.ai-response',
      'article',
      '.markdown',
      'main',
    ];
    for (const sel of specificSelectors) {
      const nodes = Array.from(document.querySelectorAll(sel));
      if (nodes.length > 0) {
        const last = nodes[nodes.length - 1] as HTMLElement;
        const txt = (last.innerText || '').trim();
        if (txt.length > 0) {
          return txt.slice(0, 16000);
        }
      }
    }
    return ((document.body && document.body.innerText) || '').trim().slice(0, 16000);
  });
}

function promptWantsComputerGovernanceBridge(prompt: string): boolean {
  return /\b(crea|crear|escribe|escribir|guarda|guardar|archivo|workspace|bash|terminal|ejecuta|ejecutar|comando|script|python|node|ffmpeg|descarga|descargar|presenta|presentar|muestra|mostrar|reproduce|reproducir|computador|sistema|procesos|disco|memoria|carpeta|video|audio|entorno|so|linux|gestor|ventanas|i3|programa|resides)\b/i.test(
    prompt
  );
}

function buildWebPromptText(params: {
  userPrompt: string;
  historyMessages: ChatMessage[];
  systemInstruction: string;
  computerGovernance: boolean;
  compactPromptOnly?: boolean;
  finalUrl: string;
}): string {
  const promptLower = params.userPrompt.trim().toLowerCase();
  const asksResidence =
    /\b(entorno|resides|reside|sistema operativo|computador|pc|gestor|ventanas|i3|mint|linux|programa|vscode|opencode|cline|workspace|memoria|bash|archivo)\b/i.test(
      promptLower
    );
  const isSearchBoxOnly =
    params.compactPromptOnly &&
    /google\./i.test(params.finalUrl) &&
    !params.finalUrl.includes('udm=50') &&
    !asksResidence &&
    !promptWantsComputerGovernanceBridge(params.userPrompt);

  if (isSearchBoxOnly) {
    return params.userPrompt.trim();
  }

  const recentHistory = params.historyMessages
    .slice(-3)
    .map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content.slice(0, 220)}`)
    .join('\n');

  const webResidenceManifest = buildHostEmbodimentManifest({ webBrief: true });

  const blocks: string[] = [webResidenceManifest];
  if (recentHistory) {
    blocks.push(`Contexto reciente:\n${recentHistory}`);
  }
  if (
    params.systemInstruction &&
    params.systemInstruction.trim().length > 0 &&
    params.systemInstruction.length < 360
  ) {
    blocks.push(`Rol/Instrucción: ${params.systemInstruction.trim()}`);
  }
  blocks.push(`Tarea del usuario:\n${params.userPrompt.trim()}`);

  if (
    params.computerGovernance &&
    (!params.compactPromptOnly || promptWantsComputerGovernanceBridge(params.userPrompt))
  ) {
    blocks.push(
      [
        `COOPERACIÓN CON COMPUTADOR LOCAL (Consola Agente, ./workspace):`,
        `Si hace falta crear archivos, ejecutar Bash, controlar el sistema o presentar multimedia en el chat, agrega al final:`,
        `[PC_ACTION]{"type":"bash","command":"..."}[/PC_ACTION]`,
        `[PC_ACTION]{"type":"write_file","path":"archivo.txt","content":"..."}[/PC_ACTION]`,
        `[PC_ACTION]{"type":"present_media","path":"archivo.mp4","title":"..."}[/PC_ACTION]`,
      ].join('\n')
    );
  }

  return blocks.join('\n\n');
}

interface SingleWebAttemptOutcome {
  ok: boolean;
  finalUrl: string;
  finalTitle: string;
  clickedNavLabel: string;
  webReplyText: string;
  capturedPaths: string[];
  blockReason: string | null;
  blockKind: 'captcha' | 'cloudflare' | 'login' | 'no_composer' | 'error' | 'none';
  durationMs: number;
}

async function runSingleBrowserStrategyAttempt(params: {
  pw: PlaywrightModuleLike;
  browser: PlaywrightBrowserLike;
  strategy: WebExecutionStrategy;
  userPrompt: string;
  historyMessages: ChatMessage[];
  systemInstruction: string;
  computerGovernance: boolean;
  storedCookies: StoredBrowserCookie[];
  onStatus: (message: string) => void;
}): Promise<SingleWebAttemptOutcome> {
  const attemptStartMs = Date.now();
  const isLocalhost = isLocalhostTarget(params.strategy.url);
  const capturesAbsDir = path.join(WORKSPACE_DIR, WEB_CAPTURES_SUBDIR);
  fs.mkdirSync(capturesAbsDir, { recursive: true });
  const runStamp = `${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 5)}`;
  const step1Rel = `${WEB_CAPTURES_SUBDIR}/nav_${runStamp}.png`;
  const step2Rel = `${WEB_CAPTURES_SUBDIR}/reply_${runStamp}.png`;

  const capturedPaths: string[] = [];
  let finalUrl = params.strategy.url;
  let finalTitle = '';
  let clickedNavLabel = '';
  let webReplyText = '';
  let blockReason: string | null = null;
  let blockKind: SingleWebAttemptOutcome['blockKind'] = 'none';

  const userAgent =
    params.strategy.engine === 'firefox'
      ? 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
      : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  const context = await params.browser.newContext({
    viewport: { width: 1366, height: 900 },
    locale: 'es-ES',
    timezoneId: 'America/Bogota',
    userAgent,
  });

  try {
    await applyHumanStealthInitScript(context, params.strategy.engine);
    if (params.storedCookies.length > 0) {
      await context.addCookies(params.storedCookies).catch(() => undefined);
    }

    const page = await context.newPage();
    params.onStatus(`${params.strategy.label}: abriendo ${params.strategy.url}...`);

    await page.goto(params.strategy.url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await waitForHumanPageReady(page, {
      extraSettleMs: params.strategy.extraSettleMs,
      isLocalhost,
      onStatus: params.onStatus,
    });
    await dismissCommonConsentDialogs(page, isLocalhost);

    if (params.strategy.description.trim()) {
      params.onStatus(`Buscando en la página: "${params.strategy.description}"...`);
      const candidates = await collectInteractiveCandidates(page);
      let bestCandidate: WebInteractiveCandidate | null = null;
      let bestScore = 0;
      let bestMatched: string[] = [];

      for (const c of candidates) {
        const scored = scoreInteractiveTargetForDescription(c, params.strategy.description);
        if (scored.score > bestScore) {
          bestScore = scored.score;
          bestCandidate = c;
          bestMatched = scored.matchedTerms;
        }
      }

      if (bestCandidate && bestScore >= 20) {
        clickedNavLabel =
          bestCandidate.text ||
          bestCandidate.ariaLabel ||
          bestCandidate.title ||
          params.strategy.description;
        try {
          const targetLoc = page
            .locator(`[data-agent-web-idx="${bestCandidate.index}"]`)
            .first();
          if ((await targetLoc.count()) > 0 && (await targetLoc.isVisible())) {
            await humanScrollAndClick(page, targetLoc, isLocalhost);
            await waitForHumanPageReady(page, {
              extraSettleMs: params.strategy.extraSettleMs,
              isLocalhost,
              onStatus: params.onStatus,
            });
            await dismissCommonConsentDialogs(page, isLocalhost);
          }
        } catch {
          clickedNavLabel = `${clickedNavLabel} (intentado · coincidencias: ${bestMatched.join(', ')})`;
        }
      }
    }

    await page.screenshot({ path: path.join(WORKSPACE_DIR, step1Rel), fullPage: false });
    capturedPaths.push(step1Rel);

    finalUrl = page.url();
    finalTitle = await page.title().catch(() => '');
    const pageBodyText = await page
      .evaluate(() => ((document.body && document.body.innerText) || '').slice(0, 4000))
      .catch(() => '');

    const composer = await findVisibleComposerLocator(page);
    const blockCheck = detectWebPageBlockOrLogin({
      url: finalUrl,
      title: finalTitle,
      bodyText: pageBodyText,
      hasComposer: Boolean(composer),
    });

    if (blockCheck.blocked || !composer) {
      blockKind = blockCheck.blocked
        ? (blockCheck.kind as SingleWebAttemptOutcome['blockKind'])
        : 'no_composer';
      blockReason =
        blockCheck.reason ||
        `No se encontró un cuadro de texto o prompt interactivo visible en ${finalUrl} (título: "${finalTitle || 'sin título'}").`;
      return {
        ok: false,
        finalUrl,
        finalTitle,
        clickedNavLabel,
        webReplyText: '',
        capturedPaths,
        blockReason,
        blockKind,
        durationMs: Date.now() - attemptStartMs,
      };
    }

    const beforeReply = await readCandidateResponseText(page);
    const beforeCount = await page
      .evaluate(() =>
        document.querySelectorAll(
          '[data-message-author-role="assistant"], model-response, [data-ai-response], article, .ai-response'
        ).length
      )
      .catch(() => 0);

    const webPrompt = buildWebPromptText({
      userPrompt: params.userPrompt,
      historyMessages: params.historyMessages,
      systemInstruction: params.systemInstruction,
      computerGovernance: params.computerGovernance,
      compactPromptOnly: params.strategy.compactPromptOnly,
      finalUrl,
    });

    params.onStatus(
      `Escribiendo tarea con cadencia humana en ${finalTitle || finalUrl}...`
    );

    await typeLikeHuman(page, composer.locator, webPrompt, isLocalhost);

    const submitSelectors = [
      'button[data-testid="send-button"]',
      'button[aria-label*="Enviar" i]',
      'button[aria-label*="Send" i]',
      'button[aria-label*="Submit" i]',
      'button[aria-label*="Buscar" i]',
      'button[aria-label*="Search" i]',
      'button[type="submit"]',
      'button:has-text("Enviar")',
      'button:has-text("Send")',
    ];
    let clickedSubmit = false;
    for (const sSel of submitSelectors) {
      try {
        const sLoc = page.locator(sSel).first();
        if ((await page.locator(sSel).count()) > 0 && (await sLoc.isVisible())) {
          await humanScrollAndClick(page, sLoc, isLocalhost);
          clickedSubmit = true;
          break;
        }
      } catch {
        // try next submit button
      }
    }
    if (!clickedSubmit) {
      await page.keyboard.press('Enter').catch(() => undefined);
    }

    const pollStart = Date.now();
    let latestText = '';
    let lastChangedAt = Date.now();
    const waitLimitMs = isLocalhost ? 8000 : 26000;

    while (Date.now() - pollStart < waitLimitMs) {
      await page.waitForTimeout(isLocalhost ? 120 : 520);
      const nowCount = await page
        .evaluate(() =>
          document.querySelectorAll(
            '[data-message-author-role="assistant"], model-response, [data-ai-response], article, .ai-response'
          ).length
        )
        .catch(() => 0);
      const candidate = await readCandidateResponseText(page);
      if (
        candidate &&
        (candidate !== beforeReply || nowCount > beforeCount) &&
        candidate !== latestText
      ) {
        latestText = candidate;
        lastChangedAt = Date.now();
      } else if (latestText && Date.now() - lastChangedAt >= (isLocalhost ? 220 : 1400)) {
        break;
      }
    }

    // Re-check if submit triggered CAPTCHA / login redirect
    await waitForHumanPageReady(page, {
      extraSettleMs: isLocalhost ? 60 : 500,
      isLocalhost,
    });
    finalUrl = page.url();
    finalTitle = await page.title().catch(() => '');
    const afterBodyText = await page
      .evaluate(() => ((document.body && document.body.innerText) || '').slice(0, 4000))
      .catch(() => '');
    const afterBlock = detectWebPageBlockOrLogin({
      url: finalUrl,
      title: finalTitle,
      bodyText: afterBodyText,
      hasComposer: Boolean(await findVisibleComposerLocator(page)),
    });

    await page.screenshot({ path: path.join(WORKSPACE_DIR, step2Rel), fullPage: false });
    capturedPaths.push(step2Rel);

    if (afterBlock.blocked) {
      return {
        ok: false,
        finalUrl,
        finalTitle,
        clickedNavLabel,
        webReplyText: '',
        capturedPaths,
        blockReason: afterBlock.reason || 'Bloqueo anti-bot tras enviar el prompt.',
        blockKind: afterBlock.kind as SingleWebAttemptOutcome['blockKind'],
        durationMs: Date.now() - attemptStartMs,
      };
    }

    webReplyText = latestText.trim() || afterBodyText.trim().slice(0, 4000);
    return {
      ok: true,
      finalUrl,
      finalTitle,
      clickedNavLabel,
      webReplyText,
      capturedPaths,
      blockReason: null,
      blockKind: 'none',
      durationMs: Date.now() - attemptStartMs,
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      finalUrl,
      finalTitle,
      clickedNavLabel,
      webReplyText: '',
      capturedPaths,
      blockReason: `Error de navegación web: ${errMsg}`,
      blockKind: 'error',
      durationMs: Date.now() - attemptStartMs,
    };
  } finally {
    await context.close?.().catch(() => undefined);
  }
}

export async function runWebLlmAgentTurn(params: {
  model: string;
  webLlmConfig?: WebLlmConfig;
  systemInstruction: string;
  historyMessages: ChatMessage[];
  userPrompt: string;
  enabledTools: {
    bash: boolean;
    memory: boolean;
    mcp: boolean;
  };
  allowedToolNames?: string[];
  sandboxPolicy?: RoleSandboxPolicy;
  scopedOutputDir?: string;
  isolatedLabId?: string;
  onSecurityBlock?: (reason: string, toolName: string) => void;
  onDelegate?: (payload: { targetRoleId: string; reason: string; subtask: string }) => void;
  onEvent: (evt: AgentEvent) => void;
}): Promise<{ text: string; traces: ToolExecutionTrace[] }> {
  enterAgentRun();
  const traces: ToolExecutionTrace[] = [];

  const emitTraceStart = (
    toolName: string,
    category: ToolExecutionTrace['category'],
    args: Record<string, unknown>
  ): ToolExecutionTrace => {
    const trace: ToolExecutionTrace = {
      id: crypto.randomUUID(),
      toolName,
      category,
      args,
      status: 'running',
    };
    traces.push(trace);
    params.onEvent({ type: 'tool_start', data: { trace } });
    return trace;
  };

  const emitTraceFinish = (
    trace: ToolExecutionTrace,
    patch: Partial<ToolExecutionTrace>
  ) => {
    Object.assign(trace, patch);
    params.onEvent({ type: 'tool_result', data: { trace } });
  };

  const resolvedConfig = resolveDefaultWebConfigForModel(params.model, params.webLlmConfig);
  const computerGovernance = resolvedConfig.computerGovernance !== false;
  const preferredBrowserEngine = resolvedConfig.browserEngine || 'auto';
  const targetUrl = normalizeWebLlmUrl(resolvedConfig.url);
  const navDescription = resolvedConfig.description.trim();
  const isLocalhost = isLocalhostTarget(targetUrl);

  const rawStrategies = buildWebRetryStrategies({
    initialUrl: targetUrl,
    description: navDescription,
    userPrompt: params.userPrompt,
    browserEngine: preferredBrowserEngine,
    isFastLocalhost: isLocalhost,
  });

  const availableBrowsers = getAvailableWebBrowsers();
  const strategies =
    preferredBrowserEngine === 'auto'
      ? rawStrategies.filter((st) =>
          st.engine === 'firefox'
            ? availableBrowsers.firefox.available
            : availableBrowsers.chromium.available
        )
      : rawStrategies;

  const activeStrategies = strategies.length > 0 ? strategies : rawStrategies;
  const storedCookies = loadStoredWebCookies();
  const browsersByEngine = new Map<'chromium' | 'firefox', PlaywrightBrowserLike>();
  let successOutcome: SingleWebAttemptOutcome | null = null;
  let winningStrategy: WebExecutionStrategy | null = null;
  const attemptedFailures: Array<{
    strategy: WebExecutionStrategy;
    outcome: SingleWebAttemptOutcome;
  }> = [];

  const launchForEngine = async (
    pw: PlaywrightModuleLike,
    engine: 'chromium' | 'firefox'
  ): Promise<PlaywrightBrowserLike> => {
    const existing = browsersByEngine.get(engine);
    if (existing) return existing;

    if (engine === 'firefox') {
      if (!pw.firefox || !availableBrowsers.firefox.available) {
        throw new Error(
          'El motor Firefox no tiene un binario instalado en este servidor (/ms-playwright/firefox no encontrado). Puedes instalarlo desde Sistema o seleccionar Auto / Chromium.'
        );
      }
      const ffBrowser = await pw.firefox.launch({
        headless: true,
        ...(availableBrowsers.firefox.executablePath
          ? { executablePath: availableBrowsers.firefox.executablePath }
          : {}),
        firefoxUserPrefs: {
          'dom.webdriver.enabled': false,
          useAutomationExtension: false,
          'privacy.trackingprotection.enabled': false,
          'intl.accept_languages': 'es-ES, es, en-US, en',
        },
      });
      browsersByEngine.set('firefox', ffBrowser);
      return ffBrowser;
    }

    const defaultPwChromPath = pw.chromium.executablePath?.();
    const needsCustomChromPath =
      Boolean(availableBrowsers.chromium.executablePath) &&
      (!defaultPwChromPath || !fs.existsSync(defaultPwChromPath));

    const chromBrowser = await pw.chromium.launch({
      headless: true,
      ...(needsCustomChromPath && availableBrowsers.chromium.executablePath
        ? { executablePath: availableBrowsers.chromium.executablePath }
        : {}),
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
        '--disable-dev-shm-usage',
      ],
    });
    browsersByEngine.set('chromium', chromBrowser);
    return chromBrowser;
  };

  try {
    const pw = loadPlaywright();

    for (let i = 0; i < activeStrategies.length; i += 1) {
      const strategy = activeStrategies[i];
      if (i > 0) {
        const backoffMs = isLocalhost ? 120 : randomBetween(1200, 2200);
        params.onEvent({
          type: 'status',
          data: {
            message: `Reintentando con ajuste de estrategia (${i + 1}/${activeStrategies.length}): ${strategy.label}...`,
          },
        });
        await new Promise((r) => setTimeout(r, backoffMs));
      }

      const browserTrace = emitTraceStart('web_llm_browser', 'workspace', {
        strategy: strategy.label,
        engine: strategy.engine,
        url: strategy.url,
        description: strategy.description,
        computerGovernance,
        attempt: i + 1,
      });

      let outcome: SingleWebAttemptOutcome;
      try {
        const engineBrowser = await launchForEngine(pw, strategy.engine);
        outcome = await runSingleBrowserStrategyAttempt({
          pw,
          browser: engineBrowser,
          strategy,
          userPrompt: params.userPrompt,
          historyMessages: params.historyMessages,
          systemInstruction: params.systemInstruction,
          computerGovernance,
          storedCookies,
          onStatus: (message) => params.onEvent({ type: 'status', data: { message } }),
        });
      } catch (launchErr) {
        const errMsg = launchErr instanceof Error ? launchErr.message : String(launchErr);
        outcome = {
          ok: false,
          finalUrl: strategy.url,
          finalTitle: '',
          clickedNavLabel: '',
          webReplyText: '',
          capturedPaths: [],
          blockReason: errMsg,
          blockKind: 'error',
          durationMs: 0,
        };
      }

      if (outcome.ok) {
        emitTraceFinish(browserTrace, {
          status: 'completed',
          durationMs: outcome.durationMs,
          summary: `[${strategy.engine}] ${strategy.label} -> Respuesta obtenida de ${outcome.finalTitle || outcome.finalUrl}`,
          output: [
            `Motor navegador: ${strategy.engine}`,
            `Estrategia exitosa: ${strategy.label}`,
            `URL final: ${outcome.finalUrl}`,
            `Título: ${outcome.finalTitle}`,
            outcome.clickedNavLabel ? `Sección alcanzada: ${outcome.clickedNavLabel}` : '',
            `Respuesta capturada (${outcome.webReplyText.length} caracteres):`,
            outcome.webReplyText.slice(0, 2200),
          ]
            .filter(Boolean)
            .join('\n'),
          mediaPaths: outcome.capturedPaths,
        });
        successOutcome = outcome;
        winningStrategy = strategy;
        break;
      }

      emitTraceFinish(browserTrace, {
        status: 'error',
        durationMs: outcome.durationMs,
        summary: `Intento ${i + 1} fallido [${strategy.engine}] (${outcome.blockKind}): ${outcome.finalUrl}`,
        output: [
          `Motor navegador: ${strategy.engine}`,
          `Estrategia probada: ${strategy.label}`,
          `URL final: ${outcome.finalUrl}`,
          `Título: ${outcome.finalTitle}`,
          outcome.clickedNavLabel ? `Navegación ejecutada: ${outcome.clickedNavLabel}` : '',
          `Motivo: ${outcome.blockReason}`,
          outcome.capturedPaths.length > 0
            ? `Captura real: ./workspace/${outcome.capturedPaths[0]}`
            : '',
        ]
          .filter(Boolean)
          .join('\n'),
        mediaPaths: outcome.capturedPaths,
      });
      attemptedFailures.push({ strategy, outcome });

      // Skip extra Google/Gemini retries if non-recoverable unreachable error on localhost test
      if (outcome.blockKind === 'error' && isLocalhost && i >= 1) {
        break;
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const errTrace = emitTraceStart('web_llm_browser', 'workspace', {
      url: targetUrl,
      description: navDescription,
      engine: preferredBrowserEngine,
    });
    emitTraceFinish(errTrace, {
      status: 'error',
      durationMs: 0,
      summary: 'Error al iniciar navegador Playwright Vía Web',
      output: errMsg,
    });
    attemptedFailures.push({
      strategy: activeStrategies[0],
      outcome: {
        ok: false,
        finalUrl: targetUrl,
        finalTitle: '',
        clickedNavLabel: '',
        webReplyText: '',
        capturedPaths: [],
        blockReason: errMsg,
        blockKind: 'error',
        durationMs: 0,
      },
    });
  } finally {
    for (const br of browsersByEngine.values()) {
      await br.close().catch(() => undefined);
    }
  }

  // Stage 2: Return Web LLM answer (and execute Computer Governance if enabled)
  const governanceNotes: string[] = [];
  if (successOutcome) {
    if (computerGovernance && successOutcome.webReplyText) {
    const { mcpMap } = buildToolDeclarations({
      bash: params.enabledTools.bash,
      memory: params.enabledTools.memory,
      mcp: params.enabledTools.mcp,
      allowedToolNames: params.allowedToolNames,
    });

    const parsedActions = parseComputerGovernanceActions(successOutcome.webReplyText);

    if (parsedActions.length > 0) {
      params.onEvent({
        type: 'status',
        data: {
          message: `Ejecutando ${parsedActions.length} acción(es) de gobernanza en el computador...`,
        },
      });

      for (const action of parsedActions) {
        let toolName = '';
        let args: Record<string, unknown> = {};
        if (action.type === 'bash' && action.command) {
          toolName = 'run_bash';
          args = { command: action.command };
        } else if (action.type === 'host_exec' && action.command) {
          toolName = 'host_system_control';
          args = { action: 'exec', command: action.command };
        } else if (action.type === 'write_file' && action.path) {
          toolName = 'write_workspace_file';
          args = { path: action.path, content: action.content ?? '' };
        } else if (action.type === 'present_media') {
          toolName = 'present_media_in_chat';
          args = {
            ...(action.path ? { path: action.path } : {}),
            ...(action.youtubeUrl ? { youtubeUrl: action.youtubeUrl } : {}),
            ...(action.title ? { title: action.title } : {}),
          };
        } else if (action.type === 'memory' && action.key && action.content) {
          toolName = 'memory_write';
          args = {
            key: action.key,
            content: action.content,
            category: action.category || 'web_llm',
          };
        }

        if (!toolName) continue;
        const tr = emitTraceStart(toolName, classifyToolCategory(toolName), args);
        const startMs = Date.now();
        const res = await executeToolCall(toolName, args, mcpMap, {
          sandboxPolicy: params.sandboxPolicy,
          scopedOutputDir: params.scopedOutputDir,
          isolatedLabId: params.isolatedLabId,
          onSecurityBlock: params.onSecurityBlock,
          onDelegate: params.onDelegate,
        });
        emitTraceFinish(tr, {
          status: res.ok ? 'completed' : 'error',
          summary: res.summary,
          output: res.output,
          durationMs: Date.now() - startMs,
          mediaPaths: res.mediaPaths,
          embedItems: res.embedItems,
        });
        governanceNotes.push(`${toolName}: ${res.summary}`);
      }
    } else if (promptWantsComputerGovernanceBridge(params.userPrompt)) {
      const localStatus = await getLocalLlmStatus().catch(() => null);
      if (localStatus?.running) {
        const installedLocal = getInstalledLocalModelId();
        if (installedLocal) {
          try {
            params.onEvent({
              type: 'status',
              data: {
                message: `Ejecutando acciones en el computador a partir de la respuesta web...`,
              },
            });
            const hostManifest = buildHostEmbodimentManifest({ compact: true });
            const localRes = await runLocalAgentTurn({
              model: installedLocal,
              systemInstruction: `${hostManifest}\nEres el brazo ejecutor en el computador real del LLM Vía Web. Ejecuta únicamente las herramientas necesarias para materializar la respuesta del LLM web en ./workspace o en el chat.`,
              historyMessages: [],
              userPrompt: `TAREA DEL USUARIO:\n${params.userPrompt}\n\nRESPUESTA DEL LLM WEB (${successOutcome.finalUrl}):\n${successOutcome.webReplyText.slice(0, 1800)}\n\nEjecuta en el computador real lo necesario (archivos, bash, host_system_control o present_media_in_chat) y resume lo hecho.`,
              enabledTools: params.enabledTools,
              allowedToolNames: params.allowedToolNames,
              sandboxPolicy: params.sandboxPolicy,
              scopedOutputDir: params.scopedOutputDir,
              isolatedLabId: params.isolatedLabId,
              onSecurityBlock: params.onSecurityBlock,
              onDelegate: params.onDelegate,
              skipHandoffBrief: true,
              maxSteps: 4,
              maxTokens: 520,
              completionTimeoutMs: 45000,
              onEvent: (evt) => {
                if (evt.type === 'tool_start') {
                  const t = evt.data.trace as ToolExecutionTrace | undefined;
                  if (t) traces.push(t);
                } else if (evt.type === 'tool_result') {
                  const t = evt.data.trace as ToolExecutionTrace | undefined;
                  if (t) {
                    const idx = traces.findIndex((x) => x.id === t.id);
                    if (idx >= 0) traces[idx] = t;
                  }
                }
                params.onEvent(evt);
              },
            });
            if (localRes.text.trim()) {
              governanceNotes.push(localRes.text.trim());
            }
          } catch {
            // Optional local bridge best effort
          }
        }
      }
    }
    }

    leaveAgentRun();

    const cleanedReply = successOutcome.webReplyText
      .replace(/\[PC_ACTION\][\s\S]*?\[\/PC_ACTION\]/gi, '')
      .replace(/```pc_action[\s\S]*?```/gi, '')
      .trim();

    const finalTextParts = [
      `**Respuesta vía Web (${successOutcome.finalTitle || successOutcome.finalUrl})**`,
      attemptedFailures.length > 0 && winningStrategy
        ? `_Estrategia ajustada automáticamente tras ${attemptedFailures.length} intento(s) previo(s): ${winningStrategy.label}_`
        : '',
      successOutcome.clickedNavLabel
        ? `_Sección seleccionada según instrucción ("${navDescription}"): ${successOutcome.clickedNavLabel}_`
        : '',
      cleanedReply || successOutcome.webReplyText,
      governanceNotes.length > 0
        ? `**Gobernanza ejecutada en el computador:**\n- ${governanceNotes.join('\n- ')}`
        : '',
    ].filter(Boolean);

    return {
      text: finalTextParts.join('\n\n'),
      traces,
    };
  }

  // Stage 3: All web browser retries failed -> Force the Cognitive Brain to adjust strategy!
  let brainEscalationText = '';
  const shouldEscalateToBrain = !isLocalhost && attemptedFailures.length > 0;

  if (shouldEscalateToBrain) {
    const escalationPrompt = buildWebFailureEscalationPrompt({
      userPrompt: params.userPrompt,
      attemptedStrategies: attemptedFailures.map((a) => ({
        label: a.strategy.label,
        url: a.outcome.finalUrl,
        reason: a.outcome.blockReason || 'Fallo de navegación',
      })),
      hostSummary: buildHostEmbodimentManifest({ webBrief: true }),
    });

    const localStatus = await getLocalLlmStatus().catch(() => null);
    const installedLocal = localStatus?.running ? getInstalledLocalModelId() : null;
    const hasGeminiKey = Boolean((process.env.GEMINI_API_KEY || '').trim());

    if (hasGeminiKey || installedLocal) {
      params.onEvent({
        type: 'status',
        data: {
          message: `Navegación web bloqueada tras ${attemptedFailures.length} intento(s); obligando al cerebro a buscar ajuste de estrategia...`,
        },
      });

      const forwardNestedEvents = (evt: AgentEvent) => {
        if (evt.type === 'tool_start') {
          const t = evt.data.trace as ToolExecutionTrace | undefined;
          if (t) traces.push(t);
        } else if (evt.type === 'tool_result') {
          const t = evt.data.trace as ToolExecutionTrace | undefined;
          if (t) {
            const idx = traces.findIndex((x) => x.id === t.id);
            if (idx >= 0) traces[idx] = t;
          }
        }
        if (evt.type !== 'assistant_text') {
          params.onEvent(evt);
        }
      };

      try {
        if (hasGeminiKey) {
          const gemRes = await runGeminiAgentTurn({
            model: 'gemini-3.1-flash-lite',
            systemInstruction: params.systemInstruction,
            historyMessages: params.historyMessages,
            userPrompt: escalationPrompt,
            enabledTools: params.enabledTools,
            allowedToolNames: params.allowedToolNames,
            sandboxPolicy: params.sandboxPolicy,
            scopedOutputDir: params.scopedOutputDir,
            isolatedLabId: params.isolatedLabId,
            onSecurityBlock: params.onSecurityBlock,
            onDelegate: params.onDelegate,
            onEvent: forwardNestedEvents,
          });
          brainEscalationText = gemRes.text.trim();
        } else if (installedLocal) {
          const locRes = await runLocalAgentTurn({
            model: installedLocal,
            systemInstruction: params.systemInstruction,
            historyMessages: params.historyMessages,
            userPrompt: escalationPrompt,
            enabledTools: params.enabledTools,
            allowedToolNames: params.allowedToolNames,
            sandboxPolicy: params.sandboxPolicy,
            scopedOutputDir: params.scopedOutputDir,
            isolatedLabId: params.isolatedLabId,
            onSecurityBlock: params.onSecurityBlock,
            onDelegate: params.onDelegate,
            maxSteps: 6,
            maxTokens: 700,
            completionTimeoutMs: 60000,
            onEvent: forwardNestedEvents,
          });
          brainEscalationText = locRes.text.trim();
        }
      } catch {
        // Fall through to honest structured strategy report below
      }
    }
  }

  leaveAgentRun();

  const lastAttempt = attemptedFailures[attemptedFailures.length - 1];
  const allCaptures = attemptedFailures.flatMap((a) => a.outcome.capturedPaths);
  const attemptsReport = attemptedFailures
    .map(
      (a, idx) =>
        `${idx + 1}. **${a.strategy.label}** (${a.outcome.finalUrl}): ${a.outcome.blockReason || 'Fallo'}`
    )
    .join('\n');

  if (brainEscalationText) {
    return {
      text: [
        brainEscalationText,
        `---`,
        `**Bitácora transparente de intentos web (antes del ajuste de estrategia):**\n${attemptsReport}`,
        allCaptures.length > 0
          ? `**Capturas guardadas en workspace:** ${allCaptures.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      traces,
    };
  }

  const honestReport = [
    `No se pudo completar la consulta tras ${attemptedFailures.length} estrategia(s) adaptativa(s) en el navegador web.`,
    attemptsReport,
    allCaptures.length > 0
      ? `**Capturas reales del navegador guardadas:** ${allCaptures.join(', ')} (visibles en las trazas del chat).`
      : '',
    lastAttempt?.outcome.blockKind === 'captcha' || lastAttempt?.outcome.blockKind === 'login'
      ? `Para atravesar verificación anti-bot o sesión personal desde este servidor, importa tus cookies en **Instrucción del sistema → Cookies navegador Vía Web** o usa un modelo por **API** / **Local**.`
      : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  return { text: honestReport, traces };
}

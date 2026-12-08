import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { RoleSandboxPolicy } from '../src/lib/cognitiveHarness';
import { resolveDefaultWebConfigForModel } from '../src/lib/labEngine';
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

interface StoredBrowserCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires?: number;
  httpOnly?: boolean;
  secure?: boolean;
}

interface PlaywrightModuleLike {
  chromium: {
    launch: (opts: Record<string, unknown>) => Promise<PlaywrightBrowserLike>;
  };
}

interface PlaywrightBrowserLike {
  newContext: (opts?: Record<string, unknown>) => Promise<PlaywrightContextLike>;
  close: () => Promise<void>;
}

interface PlaywrightContextLike {
  addCookies: (cookies: StoredBrowserCookie[]) => Promise<void>;
  newPage: () => Promise<PlaywrightPageLike>;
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
  };
}

interface PlaywrightLocatorLike {
  count: () => Promise<number>;
  nth: (i: number) => PlaywrightLocatorLike;
  first: () => PlaywrightLocatorLike;
  isVisible: () => Promise<boolean>;
  scrollIntoViewIfNeeded: () => Promise<void>;
  click: (opts?: Record<string, unknown>) => Promise<void>;
  fill: (value: string) => Promise<void>;
  type: (value: string, opts?: Record<string, unknown>) => Promise<void>;
  innerText: () => Promise<string>;
  evaluate: <T>(fn: (el: Element) => T) => Promise<T>;
}

function loadPlaywright(): PlaywrightModuleLike {
  const candidates = [
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright',
    '/usr/local/lib/node_modules/playwright',
  ];
  for (const modPath of candidates) {
    try {
      const mod = require(modPath) as PlaywrightModuleLike;
      if (mod?.chromium?.launch) {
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

export function parseCookiesInputToPlaywright(raw: string): StoredBrowserCookie[] {
  const clean = (raw || '').trim();
  if (!clean) {
    throw new Error('El contenido de cookies web está vacío.');
  }

  // Try JSON array first (EditThisCookie / Playwright JSON export)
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

  // Netscape cookies.txt format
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

function loadStoredWebCookies(): StoredBrowserCookie[] {
  try {
    if (!fs.existsSync(WEB_COOKIES_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(WEB_COOKIES_FILE, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as StoredBrowserCookie[]) : [];
  } catch {
    return [];
  }
}

async function dismissCommonConsentDialogs(page: PlaywrightPageLike): Promise<void> {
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
        await loc.click({ timeout: 1500 });
        await page.waitForTimeout(350);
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

async function collectInteractiveCandidates(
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

function buildWebPromptText(params: {
  userPrompt: string;
  historyMessages: ChatMessage[];
  systemInstruction: string;
  computerGovernance: boolean;
}): string {
  const recentHistory = params.historyMessages
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Usuario' : 'Asistente'}: ${m.content.slice(0, 280)}`)
    .join('\n');

  const blocks: string[] = [];
  if (recentHistory) {
    blocks.push(`Contexto reciente:\n${recentHistory}`);
  }
  if (params.systemInstruction && params.systemInstruction.trim().length > 0 && params.systemInstruction.length < 400) {
    blocks.push(`Rol/Instrucción: ${params.systemInstruction.trim()}`);
  }
  blocks.push(`Tarea del usuario:\n${params.userPrompt.trim()}`);

  if (params.computerGovernance) {
    blocks.push(
      [
        `COOPERACIÓN CON COMPUTADOR LOCAL (Consola Agente, carpeta ./workspace):`,
        `Si para completar la tarea hace falta crear archivos, ejecutar comandos en Bash, controlar el sistema o presentar video/audio/imágenes en el chat, incluye al final bloques exactos:`,
        `[PC_ACTION]{"type":"bash","command":"..."}[/PC_ACTION]`,
        `[PC_ACTION]{"type":"write_file","path":"archivo.txt","content":"..."}[/PC_ACTION]`,
        `[PC_ACTION]{"type":"present_media","path":"archivo.mp4","title":"..."}[/PC_ACTION]`,
        `Responde también en español de forma clara y directa.`,
      ].join('\n')
    );
  }

  return blocks.join('\n\n');
}

function promptWantsComputerGovernanceBridge(prompt: string): boolean {
  return /\b(crea|crear|escribe|escribir|guarda|guardar|archivo|workspace|bash|terminal|ejecuta|ejecutar|comando|script|python|node|ffmpeg|descarga|descargar|presenta|presentar|muestra|mostrar|reproduce|reproducir|computador|sistema|procesos|disco|memoria|carpeta|video|audio)\b/i.test(
    prompt
  );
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
  const targetUrl = normalizeWebLlmUrl(resolvedConfig.url);
  const navDescription = resolvedConfig.description.trim();

  const capturesAbsDir = path.join(WORKSPACE_DIR, WEB_CAPTURES_SUBDIR);
  fs.mkdirSync(capturesAbsDir, { recursive: true });
  const runStamp = `${Date.now().toString(36)}_${crypto.randomUUID().slice(0, 5)}`;
  const step1Rel = `${WEB_CAPTURES_SUBDIR}/nav_${runStamp}.png`;
  const step2Rel = `${WEB_CAPTURES_SUBDIR}/reply_${runStamp}.png`;

  const browserTrace = emitTraceStart('web_llm_browser', 'workspace', {
    url: targetUrl,
    description: navDescription,
    computerGovernance,
  });

  const browserStartMs = Date.now();
  let browser: PlaywrightBrowserLike | null = null;
  let webReplyText = '';
  let finalUrl = targetUrl;
  let finalTitle = '';
  let clickedNavLabel = '';
  let capturedPaths: string[] = [];
  let blockReason: string | null = null;

  try {
    params.onEvent({
      type: 'status',
      data: { message: `Abriendo navegador Chromium en ${targetUrl}...` },
    });

    const pw = loadPlaywright();
    browser = await pw.chromium.launch({
      headless: true,
      args: [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-blink-features=AutomationControlled',
      ],
    });

    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'es-ES',
      userAgent:
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    });

    const storedCookies = loadStoredWebCookies();
    if (storedCookies.length > 0) {
      await context.addCookies(storedCookies).catch(() => undefined);
    }

    const page = await context.newPage();
    await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    await dismissCommonConsentDialogs(page);

    // Follow navigation description if provided (e.g., "ir a la seccion IA")
    if (navDescription) {
      params.onEvent({
        type: 'status',
        data: { message: `Buscando en la página: "${navDescription}"...` },
      });
      const candidates = await collectInteractiveCandidates(page);
      let bestCandidate: WebInteractiveCandidate | null = null;
      let bestScore = 0;
      let bestMatched: string[] = [];

      for (const c of candidates) {
        const scored = scoreInteractiveTargetForDescription(c, navDescription);
        if (scored.score > bestScore) {
          bestScore = scored.score;
          bestCandidate = c;
          bestMatched = scored.matchedTerms;
        }
      }

      if (bestCandidate && bestScore >= 20) {
        clickedNavLabel =
          bestCandidate.text || bestCandidate.ariaLabel || bestCandidate.title || navDescription;
        try {
          const targetLoc = page
            .locator(`[data-agent-web-idx="${bestCandidate.index}"]`)
            .first();
          if ((await targetLoc.count()) > 0 && (await targetLoc.isVisible())) {
            await targetLoc.scrollIntoViewIfNeeded().catch(() => undefined);
            await targetLoc.click({ timeout: 5000 });
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => undefined);
            await page.waitForTimeout(700);
            await dismissCommonConsentDialogs(page);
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
      blockReason =
        blockCheck.reason ||
        `No se encontró un cuadro de texto o prompt interactivo visible en ${finalUrl} (título: "${finalTitle || 'sin título'}").`;
      emitTraceFinish(browserTrace, {
        status: 'error',
        durationMs: Date.now() - browserStartMs,
        summary: `Bloqueado o sin cuadro de prompt en ${finalUrl}`,
        output: [
          `URL final: ${finalUrl}`,
          `Título: ${finalTitle}`,
          clickedNavLabel ? `Navegación aplicada: ${clickedNavLabel}` : '',
          `Motivo: ${blockReason}`,
          `Captura real guardada en ./workspace/${step1Rel}`,
        ]
          .filter(Boolean)
          .join('\n'),
        mediaPaths: capturedPaths,
      });
    } else {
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
        computerGovernance,
      });

      params.onEvent({
        type: 'status',
        data: { message: `Enviando tarea al LLM web (${finalTitle || finalUrl})...` },
      });

      await composer.locator.click({ timeout: 3000 }).catch(() => undefined);
      await composer.locator.fill(webPrompt).catch(async () => {
        await composer.locator.type(webPrompt, { delay: 5 });
      });
      await page.waitForTimeout(250);

      // Click submit button if visible, else press Enter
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
            await sLoc.click({ timeout: 2500 });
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

      // Wait for new response text to appear and stabilize
      const pollStart = Date.now();
      let latestText = '';
      let lastChangedAt = Date.now();

      while (Date.now() - pollStart < 25000) {
        await page.waitForTimeout(450);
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
        } else if (latestText && Date.now() - lastChangedAt >= 1200) {
          break;
        }
      }

      // Check if page redirected to CAPTCHA after submit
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
        blockReason = afterBlock.reason || 'Bloqueo anti-bot tras enviar el prompt.';
        emitTraceFinish(browserTrace, {
          status: 'error',
          durationMs: Date.now() - browserStartMs,
          summary: `Bloqueado tras enviar en ${finalUrl}`,
          output: `URL: ${finalUrl}\nTítulo: ${finalTitle}\nMotivo: ${blockReason}\nCapturas: ${capturedPaths.join(', ')}`,
          mediaPaths: capturedPaths,
        });
      } else {
        webReplyText = latestText.trim() || afterBodyText.trim().slice(0, 4000);
        emitTraceFinish(browserTrace, {
          status: 'completed',
          durationMs: Date.now() - browserStartMs,
          summary: `Respuesta obtenida de ${finalTitle || finalUrl}`,
          output: [
            `URL final: ${finalUrl}`,
            `Título: ${finalTitle}`,
            clickedNavLabel ? `Sección alcanzada: ${clickedNavLabel}` : '',
            `Respuesta capturada (${webReplyText.length} caracteres):`,
            webReplyText.slice(0, 2200),
          ]
            .filter(Boolean)
            .join('\n'),
          mediaPaths: capturedPaths,
        });
      }
    }
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    blockReason = `Error de navegación web: ${errMsg}`;
    emitTraceFinish(browserTrace, {
      status: 'error',
      durationMs: Date.now() - browserStartMs,
      summary: `Fallo en navegador web`,
      output: errMsg,
      mediaPaths: capturedPaths,
    });
  } finally {
    await browser?.close().catch(() => undefined);
  }

  // Stage 2: Computer Governance on the real host
  const governanceNotes: string[] = [];
  if (computerGovernance && !blockReason && webReplyText) {
    const { mcpMap } = buildToolDeclarations({
      bash: params.enabledTools.bash,
      memory: params.enabledTools.memory,
      mcp: params.enabledTools.mcp,
      allowedToolNames: params.allowedToolNames,
    });

    const parsedActions = parseComputerGovernanceActions(webReplyText);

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
      // Optional bridge with local llama-server if running so natural-language web LLM plans execute locally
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
              userPrompt: `TAREA DEL USUARIO:\n${params.userPrompt}\n\nRESPUESTA DEL LLM WEB (${finalUrl}):\n${webReplyText.slice(0, 1800)}\n\nEjecuta en el computador real lo necesario (archivos, bash, host_system_control o present_media_in_chat) y resume lo hecho.`,
              enabledTools: params.enabledTools,
              allowedToolNames: params.allowedToolNames,
              sandboxPolicy: params.sandboxPolicy,
              scopedOutputDir: params.scopedOutputDir,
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
            // Do not fail Web LLM turn if optional local bridge fails
          }
        }
      }
    }
  }

  leaveAgentRun();

  const cleanedReply = webReplyText
    .replace(/\[PC_ACTION\][\s\S]*?\[\/PC_ACTION\]/gi, '')
    .replace(/```pc_action[\s\S]*?```/gi, '')
    .trim();

  if (blockReason) {
    const honestReport = [
      `No se pudo completar la consulta en el navegador web (${finalUrl}).`,
      `**Motivo real detectado:** ${blockReason}`,
      clickedNavLabel ? `**Navegación ejecutada:** ${clickedNavLabel}` : '',
      capturedPaths.length > 0
        ? `**Captura real del navegador guardada:** ${capturedPaths.join(', ')} (visible en las trazas del chat).`
        : '',
      `Si este sitio exige sesión o bloqueo CAPTCHA desde el servidor, puedes importar tus cookies de navegador en **Instrucción del sistema → Cookies Navegador Web IA** o cambiar a otro URL como \`https://gemini.google.com\` o \`https://chatgpt.com\`.`,
    ]
      .filter(Boolean)
      .join('\n\n');

    return { text: honestReport, traces };
  }

  const finalTextParts = [
    `**Respuesta vía Web (${finalTitle || finalUrl})**`,
    clickedNavLabel ? `_Sección seleccionada según instrucción ("${navDescription}"): ${clickedNavLabel}_` : '',
    cleanedReply || webReplyText,
    governanceNotes.length > 0
      ? `**Gobernanza ejecutada en el computador:**\n- ${governanceNotes.join('\n- ')}`
      : '',
  ].filter(Boolean);

  return {
    text: finalTextParts.join('\n\n'),
    traces,
  };
}

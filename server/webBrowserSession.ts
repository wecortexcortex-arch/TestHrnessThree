import fs from 'node:fs';
import path from 'node:path';
import {
  normalizeWebLlmUrl,
  scoreInteractiveTargetForDescription,
} from '../src/lib/webLlmUtils';
import type { EmbeddedBrowserState, WebBrowserEngine } from '../src/types';
import { ensureDirectories } from './storage';
import {
  WEB_COOKIES_FILE,
  applyHumanStealthInitScript,
  collectInteractiveCandidates,
  getAvailableWebBrowsers,
  loadPlaywright,
  loadStoredWebCookies,
} from './webLlmAgent';

interface LivePlaywrightPage {
  goto: (url: string, opts?: Record<string, unknown>) => Promise<unknown>;
  goBack: (opts?: Record<string, unknown>) => Promise<unknown>;
  reload: (opts?: Record<string, unknown>) => Promise<unknown>;
  url: () => string;
  title: () => Promise<string>;
  waitForTimeout: (ms: number) => Promise<void>;
  waitForLoadState: (state: string, opts?: Record<string, unknown>) => Promise<void>;
  screenshot: (opts: Record<string, unknown>) => Promise<Buffer>;
  locator: (selector: string) => {
    count: () => Promise<number>;
    first: () => {
      scrollIntoViewIfNeeded: () => Promise<void>;
      click: (opts?: Record<string, unknown>) => Promise<void>;
    };
  };
  mouse?: {
    move: (x: number, y: number, opts?: Record<string, unknown>) => Promise<void>;
    click: (x: number, y: number, opts?: Record<string, unknown>) => Promise<void>;
    wheel: (dx: number, dy: number) => Promise<void>;
  };
  keyboard: {
    type?: (text: string, opts?: Record<string, unknown>) => Promise<void>;
    press: (key: string) => Promise<void>;
  };
}

interface LivePlaywrightContext {
  addCookies: (cookies: ReturnType<typeof loadStoredWebCookies>) => Promise<void>;
  cookies?: () => Promise<Array<{
    name: string;
    value: string;
    domain: string;
    path: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
  }>>;
  newPage: () => Promise<LivePlaywrightPage>;
  close?: () => Promise<void>;
}

interface LivePlaywrightBrowser {
  newContext: (opts?: Record<string, unknown>) => Promise<LivePlaywrightContext>;
  close: () => Promise<void>;
}

const VIEWPORT_WIDTH = 1280;
const VIEWPORT_HEIGHT = 760;

interface ActiveSessionHolder {
  engine: 'chromium' | 'firefox';
  browser: LivePlaywrightBrowser;
  context: LivePlaywrightContext;
  page: LivePlaywrightPage;
  lastAction: string;
  error?: string;
}

let activeSession: ActiveSessionHolder | null = null;
let sessionQueue: Promise<unknown> = Promise.resolve();

function enqueueSessionOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = sessionQueue.then(fn);
  sessionQueue = next.catch(() => undefined);
  return next;
}

function resolveEngineChoice(requested?: WebBrowserEngine): 'chromium' | 'firefox' {
  const avail = getAvailableWebBrowsers();
  if (requested === 'firefox') {
    if (!avail.firefox.available) {
      throw new Error(
        'Firefox no está instalado en este servidor. Instálalo desde Instrucción del sistema → Instalar Firefox o selecciona Auto / Chromium.'
      );
    }
    return 'firefox';
  }
  if (requested === 'chromium') {
    if (!avail.chromium.available) {
      throw new Error('Chromium no está disponible en este servidor.');
    }
    return 'chromium';
  }
  // Auto prefers Chromium when available (or Firefox if only Firefox exists)
  if (avail.chromium.available) return 'chromium';
  if (avail.firefox.available) return 'firefox';
  throw new Error('No hay ningún motor de navegador (Chromium/Firefox) disponible en el servidor.');
}

async function captureFrameState(holder: ActiveSessionHolder): Promise<EmbeddedBrowserState> {
  let screenshotDataUrl: string | undefined;
  let url = 'about:blank';
  let title = '';
  try {
    url = holder.page.url() || 'about:blank';
    title = await holder.page.title().catch(() => '');
    const buf = await holder.page.screenshot({
      type: 'jpeg',
      quality: 74,
      fullPage: false,
    });
    screenshotDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
  } catch (err) {
    holder.error = err instanceof Error ? err.message : String(err);
  }
  return {
    open: true,
    engine: holder.engine,
    url,
    title,
    viewportWidth: VIEWPORT_WIDTH,
    viewportHeight: VIEWPORT_HEIGHT,
    screenshotDataUrl,
    lastAction: holder.lastAction,
    ...(holder.error ? { error: holder.error } : {}),
    updatedAt: new Date().toISOString(),
  };
}

export function openEmbeddedBrowserSession(params: {
  url?: string;
  browserEngine?: WebBrowserEngine;
}): Promise<EmbeddedBrowserState> {
  return enqueueSessionOp(async () => {
    const engine = resolveEngineChoice(params.browserEngine);
    const targetUrl = normalizeWebLlmUrl(params.url || 'https://www.google.com');

    if (activeSession && activeSession.engine !== engine) {
      await activeSession.context.close?.().catch(() => undefined);
      await activeSession.browser.close().catch(() => undefined);
      activeSession = null;
    }

    if (!activeSession) {
      const pw = loadPlaywright() as unknown as {
        chromium: {
          launch: (o: Record<string, unknown>) => Promise<LivePlaywrightBrowser>;
          executablePath?: () => string;
        };
        firefox?: {
          launch: (o: Record<string, unknown>) => Promise<LivePlaywrightBrowser>;
        };
      };
      const avail = getAvailableWebBrowsers();
      let browser: LivePlaywrightBrowser;
      if (engine === 'firefox') {
        if (!pw.firefox) {
          throw new Error('Playwright Firefox no disponible.');
        }
        browser = await pw.firefox.launch({
          headless: true,
          ...(avail.firefox.executablePath ? { executablePath: avail.firefox.executablePath } : {}),
          firefoxUserPrefs: {
            'dom.webdriver.enabled': false,
            useAutomationExtension: false,
            'intl.accept_languages': 'es-ES, es, en-US, en',
          },
        });
      } else {
        const defaultPwPath = pw.chromium.executablePath?.();
        const needsCustom =
          Boolean(avail.chromium.executablePath) &&
          (!defaultPwPath || !fs.existsSync(defaultPwPath));
        browser = await pw.chromium.launch({
          headless: true,
          ...(needsCustom && avail.chromium.executablePath
            ? { executablePath: avail.chromium.executablePath }
            : {}),
          args: [
            '--no-sandbox',
            '--disable-setuid-sandbox',
            '--disable-blink-features=AutomationControlled',
            '--disable-dev-shm-usage',
          ],
        });
      }

      const userAgent =
        engine === 'firefox'
          ? 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'
          : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

      const context = await browser.newContext({
        viewport: { width: VIEWPORT_WIDTH, height: VIEWPORT_HEIGHT },
        locale: 'es-ES',
        timezoneId: 'America/Bogota',
        userAgent,
      });

      await applyHumanStealthInitScript(
        context as unknown as Parameters<typeof applyHumanStealthInitScript>[0],
        engine
      );
      const storedCookies = loadStoredWebCookies();
      if (storedCookies.length > 0) {
        await context.addCookies(storedCookies).catch(() => undefined);
      }
      const page = await context.newPage();
      activeSession = {
        engine,
        browser,
        context,
        page,
        lastAction: `Sesión iniciada con ${engine}`,
      };
    }

    activeSession.error = undefined;
    activeSession.lastAction = `Navegando a ${targetUrl}`;
    await activeSession.page
      .goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 })
      .catch((err) => {
        if (activeSession) {
          activeSession.error = err instanceof Error ? err.message : String(err);
        }
      });
    await activeSession.page.waitForLoadState('networkidle', { timeout: 3500 }).catch(() => undefined);
    await activeSession.page.waitForTimeout(350);

    return captureFrameState(activeSession);
  });
}

export function getEmbeddedBrowserState(): Promise<EmbeddedBrowserState> {
  return enqueueSessionOp(async () => {
    if (!activeSession) {
      return {
        open: false,
        engine: 'chromium',
        url: '',
        title: '',
        viewportWidth: VIEWPORT_WIDTH,
        viewportHeight: VIEWPORT_HEIGHT,
        updatedAt: new Date().toISOString(),
      };
    }
    return captureFrameState(activeSession);
  });
}

export function interactEmbeddedBrowserSession(params: {
  action:
    | 'click'
    | 'type'
    | 'press'
    | 'scroll'
    | 'goto'
    | 'back'
    | 'reload'
    | 'follow_description'
    | 'save_cookies';
  x?: number;
  y?: number;
  text?: string;
  submit?: boolean;
  key?: string;
  deltaY?: number;
  url?: string;
  description?: string;
}): Promise<EmbeddedBrowserState & { infoMessage?: string }> {
  return enqueueSessionOp(async () => {
    if (!activeSession) {
      throw new Error('No hay una instancia de navegador abierta en la app.');
    }
    const holder = activeSession;
    holder.error = undefined;
    let infoMessage: string | undefined;

    if (params.action === 'goto' && params.url) {
      const target = normalizeWebLlmUrl(params.url);
      holder.lastAction = `Ir a ${target}`;
      await holder.page.goto(target, { waitUntil: 'domcontentloaded', timeout: 25000 });
      await holder.page.waitForTimeout(350);
    } else if (params.action === 'back') {
      holder.lastAction = 'Atrás';
      await holder.page.goBack({ waitUntil: 'domcontentloaded', timeout: 10000 }).catch(() => undefined);
      await holder.page.waitForTimeout(250);
    } else if (params.action === 'reload') {
      holder.lastAction = 'Recargar página';
      await holder.page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => undefined);
      await holder.page.waitForTimeout(250);
    } else if (params.action === 'click' && typeof params.x === 'number' && typeof params.y === 'number') {
      const cx = Math.max(1, Math.min(VIEWPORT_WIDTH - 1, Math.round(params.x)));
      const cy = Math.max(1, Math.min(VIEWPORT_HEIGHT - 1, Math.round(params.y)));
      holder.lastAction = `Clic humano en (${cx}, ${cy})`;
      if (holder.page.mouse) {
        await holder.page.mouse.move(cx, cy, { steps: 6 }).catch(() => undefined);
        await holder.page.mouse.click(cx, cy).catch(() => undefined);
      }
      await holder.page.waitForTimeout(450);
    } else if (params.action === 'type' && typeof params.text === 'string') {
      holder.lastAction = `Escribiendo "${params.text.slice(0, 32)}"`;
      if (holder.page.keyboard.type) {
        await holder.page.keyboard.type(params.text, { delay: 30 }).catch(() => undefined);
      }
      if (params.submit) {
        await holder.page.keyboard.press('Enter').catch(() => undefined);
      }
      await holder.page.waitForTimeout(450);
    } else if (params.action === 'press' && params.key) {
      holder.lastAction = `Tecla ${params.key}`;
      await holder.page.keyboard.press(params.key).catch(() => undefined);
      await holder.page.waitForTimeout(350);
    } else if (params.action === 'scroll') {
      const dy = typeof params.deltaY === 'number' ? params.deltaY : 420;
      holder.lastAction = dy >= 0 ? 'Desplazar abajo' : 'Desplazar arriba';
      await holder.page.mouse?.wheel(0, dy).catch(() => undefined);
      await holder.page.waitForTimeout(250);
    } else if (params.action === 'follow_description' && params.description) {
      const desc = params.description.trim();
      holder.lastAction = `Siguiendo: "${desc}"`;
      const candidates = await collectInteractiveCandidates(
        holder.page as unknown as Parameters<typeof collectInteractiveCandidates>[0]
      );
      let bestIdx = -1;
      let bestScore = 0;
      let bestText = '';
      for (const c of candidates) {
        const sc = scoreInteractiveTargetForDescription(c, desc);
        if (sc.score > bestScore) {
          bestScore = sc.score;
          bestIdx = c.index;
          bestText = c.text || c.ariaLabel || c.title;
        }
      }
      if (bestIdx >= 0 && bestScore >= 20) {
        const loc = holder.page.locator(`[data-agent-web-idx="${bestIdx}"]`).first();
        await loc.scrollIntoViewIfNeeded().catch(() => undefined);
        await loc.click({ timeout: 5000 }).catch(() => undefined);
        await holder.page.waitForTimeout(550);
        infoMessage = `Se hizo clic en "${bestText || desc}"`;
      } else {
        infoMessage = `No se halló un enlace o botón claro para "${desc}" en la página actual.`;
      }
    } else if (params.action === 'save_cookies') {
      if (typeof holder.context.cookies === 'function') {
        const currentCookies = await holder.context.cookies();
        ensureDirectories();
        fs.writeFileSync(WEB_COOKIES_FILE, JSON.stringify(currentCookies, null, 2), {
          encoding: 'utf-8',
          mode: 0o600,
        });
        holder.lastAction = `Cookies guardadas (${currentCookies.length})`;
        infoMessage = `Se guardaron ${currentCookies.length} cookies de la sesión para reutilizarlas en Vía Web.`;
      }
    }

    const state = await captureFrameState(holder);
    return { ...state, ...(infoMessage ? { infoMessage } : {}) };
  });
}

export function closeEmbeddedBrowserSession(): Promise<EmbeddedBrowserState> {
  return enqueueSessionOp(async () => {
    if (activeSession) {
      await activeSession.context.close?.().catch(() => undefined);
      await activeSession.browser.close().catch(() => undefined);
      activeSession = null;
    }
    return {
      open: false,
      engine: 'chromium',
      url: '',
      title: '',
      viewportWidth: VIEWPORT_WIDTH,
      viewportHeight: VIEWPORT_HEIGHT,
      updatedAt: new Date().toISOString(),
    };
  });
}

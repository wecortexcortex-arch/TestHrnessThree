export interface FailedAttemptRecord {
  toolName: string;
  signature: string;
  reason: string;
  step: number;
}

export interface StrategyPivotRecommendation {
  shouldPivot: boolean;
  consecutiveFailures: number;
  repeatedSameToolCount: number;
  directive: string;
  summaryLabel: string;
}

export interface WebExecutionStrategy {
  id:
    | 'human_direct'
    | 'clean_context_ai_route'
    | 'firefox_engine_switch'
    | 'chromium_engine_switch'
    | 'alternate_ai_portal';
  engine: 'chromium' | 'firefox';
  label: string;
  url: string;
  description: string;
  compactPromptOnly: boolean;
  extraSettleMs: number;
  reason: string;
}

export class CognitiveFailureTracker {
  private failures: FailedAttemptRecord[] = [];
  private consecutiveFailures = 0;

  recordSuccess(): void {
    this.consecutiveFailures = 0;
  }

  recordFailure(record: FailedAttemptRecord): StrategyPivotRecommendation {
    this.failures.push(record);
    this.consecutiveFailures += 1;

    const sameToolCount = this.failures.filter((f) => f.toolName === record.toolName).length;
    const sameSigCount = this.failures.filter((f) => f.signature === record.signature).length;

    const shouldPivot =
      this.consecutiveFailures >= 2 || sameToolCount >= 2 || sameSigCount >= 2;

    if (!shouldPivot) {
      return {
        shouldPivot: false,
        consecutiveFailures: this.consecutiveFailures,
        repeatedSameToolCount: sameToolCount,
        directive: '',
        summaryLabel: '',
      };
    }

    const recentReasons = this.failures
      .slice(-4)
      .map((f) => `- [${f.toolName}] ${f.reason.slice(0, 180)}`)
      .join('\n');

    const summaryLabel = `Ajuste de estrategia activado tras ${this.consecutiveFailures} fallo(s) (${record.toolName})`;
    const directive = [
      `[AJUSTE OBLIGATORIO DE ESTRATEGIA TRAS REINTENTOS FALLIDOS]`,
      `Se detectaron ${this.consecutiveFailures} fallos consecutivos (${sameToolCount} con "${record.toolName}"):`,
      recentReasons,
      `Reglas de cambio de estrategia:`,
      `1. ESTÁ PROHIBIDO repetir exactamente la misma llamada y los mismos argumentos que acaban de fallar.`,
      `2. Diagnostica la causa raíz (archivo inexistente, bloqueo anti-bot/IP, comando/código erróneo, falta de permisos o bug en la app).`,
      `3. Cambia a una estrategia alternativa real: usa otra herramienta (por ej. \`mcp__drive_sys_mcp__web_search\`, \`host_system_control\`, \`run_bash\`, \`present_media_in_chat(youtubeUrl=...)\`, \`repair_workspace_video\`, o \`app_patch_source\` si es fallo de la app) o reformula completamente los parámetros.`,
    ].join('\n');

    return {
      shouldPivot: true,
      consecutiveFailures: this.consecutiveFailures,
      repeatedSameToolCount: sameToolCount,
      directive,
      summaryLabel,
    };
  }

  getFailureCount(): number {
    return this.failures.length;
  }

  getHistory(): FailedAttemptRecord[] {
    return [...this.failures];
  }
}

export function buildWebRetryStrategies(params: {
  initialUrl: string;
  description: string;
  userPrompt: string;
  browserEngine?: 'auto' | 'chromium' | 'firefox';
  isFastLocalhost?: boolean;
}): WebExecutionStrategy[] {
  const cleanUrl = params.initialUrl.trim() || 'https://www.google.com/';
  const preferredMode = params.browserEngine || 'auto';
  const primaryEngine: 'chromium' | 'firefox' =
    preferredMode === 'firefox' ? 'firefox' : 'chromium';
  const secondaryEngine: 'chromium' | 'firefox' =
    primaryEngine === 'firefox' ? 'chromium' : 'firefox';

  let host = '';
  try {
    host = new URL(cleanUrl).hostname.toLowerCase();
  } catch {
    host = cleanUrl.toLowerCase();
  }

  const strategies: WebExecutionStrategy[] = [
    {
      id: 'human_direct',
      engine: primaryEngine,
      label: `Estrategia 1 (${primaryEngine === 'firefox' ? 'Firefox' : 'Chromium'}): Navegación humana pausada y escritura lenta`,
      url: cleanUrl,
      description: params.description,
      compactPromptOnly: host.includes('google.') && !params.description.toLowerCase().includes('ia'),
      extraSettleMs: params.isFastLocalhost ? 120 : 900,
      reason: `Primer intento con ${primaryEngine}, ritmo humano natural, pausas de carga y tecleo lento.`,
    },
  ];

  // Strategy 2 adapts route/URL with same engine or switches browser engine in Auto mode
  if (host === 'www.google.com' || host === 'google.com') {
    const querySeed = encodeURIComponent(params.userPrompt.trim().slice(0, 180));
    strategies.push({
      id: 'clean_context_ai_route',
      engine: primaryEngine,
      label: `Estrategia 2 (${primaryEngine === 'firefox' ? 'Firefox' : 'Chromium'}): Contexto limpio + Google Modo IA (udm=50)`,
      url: `https://www.google.com/search?udm=50&q=${querySeed}`,
      description: '',
      compactPromptOnly: true,
      extraSettleMs: params.isFastLocalhost ? 150 : 1800,
      reason:
        'Si Google bloqueó o no encontró el botón de Modo IA desde la portada, abre un contexto limpio directo en Modo IA con espera extendida.',
    });
    if (preferredMode === 'auto' || preferredMode === 'firefox') {
      strategies.push({
        id: secondaryEngine === 'firefox' ? 'firefox_engine_switch' : 'chromium_engine_switch',
        engine: secondaryEngine,
        label: `Estrategia 3 (Cambio a motor ${secondaryEngine === 'firefox' ? 'Firefox' : 'Chromium'}): Perfil alternativo hacia Google / Gemini Web`,
        url: 'https://gemini.google.com/app',
        description: '',
        compactPromptOnly: false,
        extraSettleMs: params.isFastLocalhost ? 150 : 2000,
        reason: `Cambia la huella completa del navegador hacia ${secondaryEngine} y apunta a Gemini Web antes de escalar al cerebro.`,
      });
    } else {
      strategies.push({
        id: 'alternate_ai_portal',
        engine: primaryEngine,
        label: 'Estrategia 3 (Chromium): Pivotar a Gemini Web (gemini.google.com)',
        url: 'https://gemini.google.com/app',
        description: '',
        compactPromptOnly: false,
        extraSettleMs: params.isFastLocalhost ? 150 : 2000,
        reason:
          'Si google.com mantiene reCAPTCHA (/sorry) tras reintento, cambia de portal web hacia Gemini Web antes de escalar al cerebro.',
      });
    }
  } else {
    strategies.push({
      id: 'clean_context_ai_route',
      engine: primaryEngine,
      label: `Estrategia 2 (${primaryEngine === 'firefox' ? 'Firefox' : 'Chromium'}): Reintento limpio con espera extendida`,
      url: cleanUrl,
      description: '',
      compactPromptOnly: true,
      extraSettleMs: params.isFastLocalhost ? 150 : 1800,
      reason:
        'Reabre en sesión limpia esperando carga completa del DOM y apuntando directo al cuadro de diálogo.',
    });
    if (preferredMode === 'auto' || preferredMode === 'firefox') {
      strategies.push({
        id: secondaryEngine === 'firefox' ? 'firefox_engine_switch' : 'chromium_engine_switch',
        engine: secondaryEngine,
        label: `Estrategia 3 (Cambio de motor a ${secondaryEngine === 'firefox' ? 'Firefox' : 'Chromium'}): Misma ruta con huella distinta`,
        url: cleanUrl,
        description: params.description,
        compactPromptOnly: false,
        extraSettleMs: params.isFastLocalhost ? 150 : 1900,
        reason: `Si el sitio bloqueó o falló con ${primaryEngine}, reintenta con el motor ${secondaryEngine} y su perfil nativo.`,
      });
    }
  }

  return strategies;
}

export function buildWebFailureEscalationPrompt(params: {
  userPrompt: string;
  attemptedStrategies: Array<{ label: string; url: string; reason: string }>;
  hostSummary: string;
}): string {
  const attemptLines = params.attemptedStrategies
    .map((a, idx) => `${idx + 1}. ${a.label} (${a.url}) -> Falló: ${a.reason}`)
    .join('\n');

  return [
    `[AJUSTE OBLIGATORIO DE ESTRATEGIA TRAS REINTENTOS FALLIDOS EN NAVEGADOR WEB]`,
    `El navegador web automatizado intentó ejecutar la tarea con comportamiento humano y reintentos adaptativos, pero todos los intentos web encontraron bloqueos externos:`,
    attemptLines,
    ``,
    `CONTEXTO REAL DE TU RESIDENCIA Y COMPUTADOR:`,
    params.hostSummary,
    ``,
    `SOLICITUD ORIGINAL DEL USUARIO:`,
    params.userPrompt,
    ``,
    `INSTRUCCIÓN PARA EL CEREBRO:`,
    `1. No repitas el mismo navegador web bloqueado.`,
    `2. Adapta tu estrategia inmediatamente usando tus herramientas disponibles (\`host_system_control\`, \`run_bash\`, \`mcp__drive_sys_mcp__web_search\`, \`present_media_in_chat\`, \`memory_search\`) o responde con precisión al usuario usando el conocimiento real del entorno donde resides.`,
    `3. Empieza explicando brevemente qué falló en la vía web y qué nueva estrategia ejecutaste para resolverlo.`,
  ].join('\n');
}

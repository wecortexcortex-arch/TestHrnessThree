export interface WebInteractiveCandidate {
  index: number;
  tag: string;
  role: string;
  text: string;
  ariaLabel: string;
  title: string;
  href: string;
  placeholder: string;
}

export interface ParsedPcAction {
  type: 'bash' | 'write_file' | 'host_exec' | 'present_media' | 'memory';
  command?: string;
  path?: string;
  content?: string;
  key?: string;
  category?: string;
  youtubeUrl?: string;
  title?: string;
}

const STOPWORDS_ES = new Set([
  'a',
  'al',
  'con',
  'de',
  'del',
  'el',
  'en',
  'es',
  'esta',
  'este',
  'hacer',
  'ir',
  'la',
  'las',
  'lo',
  'los',
  'o',
  'para',
  'por',
  'que',
  'se',
  'sin',
  'su',
  'un',
  'una',
  'y',
  'clic',
  'click',
  'entra',
  'entrar',
  'abre',
  'abrir',
  'pulsa',
  'pulsar',
  'presiona',
  'presionar',
  've',
  'luego',
  'despues',
  'después',
  'seccion',
  'sección',
  'apartado',
  'pagina',
  'página',
  'pestana',
  'pestaña',
  'boton',
  'botón',
]);

function stripAccents(input: string): string {
  return input.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function normalizeWebLlmUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return 'https://www.google.com/';
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    const lower = candidate.toLowerCase();
    const isLocalHost =
      lower.startsWith('localhost') ||
      lower.startsWith('127.0.0.1') ||
      lower.startsWith('0.0.0.0');
    candidate = `${isLocalHost ? 'http' : 'https'}://${candidate}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`URL inválida para modelo Vía Web: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(
      `Protocolo no permitido ("${parsed.protocol}"): solo se permiten URLs http:// o https://.`
    );
  }

  return parsed.toString();
}

export function buildInstructionSearchVariants(description: string): {
  rawPhrases: string[];
  keywords: string[];
  wantsAiSection: boolean;
  wantsNewChat: boolean;
} {
  const clean = stripAccents(description || '').toLowerCase().trim();
  const tokens = clean
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOPWORDS_ES.has(t));

  const wantsAiSection =
    /\b(ia|ai|modo ia|ai mode|inteligencia artificial|artificial intelligence|gemini|copilot|asistente|assistant)\b/.test(
      clean
    );
  const wantsNewChat = /\b(nuevo chat|new chat|nueva conversacion|chat)\b/.test(clean);

  const keywords = new Set<string>(tokens);
  const rawPhrases: string[] = [];

  if (clean) {
    rawPhrases.push(clean);
  }
  if (wantsAiSection) {
    rawPhrases.push('modo ia', 'ai mode', 'seccion ia', 'inteligencia artificial', 'ai overview');
    keywords.add('ia');
    keywords.add('ai');
  }
  if (wantsNewChat) {
    rawPhrases.push('nuevo chat', 'new chat');
    keywords.add('chat');
  }

  return {
    rawPhrases: Array.from(new Set(rawPhrases)),
    keywords: Array.from(keywords),
    wantsAiSection,
    wantsNewChat,
  };
}

export function scoreInteractiveTargetForDescription(
  candidate: WebInteractiveCandidate,
  description: string
): { score: number; matchedTerms: string[] } {
  const { rawPhrases, keywords, wantsAiSection, wantsNewChat } =
    buildInstructionSearchVariants(description);

  const labelRaw = [
    candidate.text,
    candidate.ariaLabel,
    candidate.title,
    candidate.placeholder,
  ]
    .filter(Boolean)
    .join(' ');
  const label = stripAccents(labelRaw).toLowerCase().replace(/\s+/g, ' ').trim();
  const hrefLower = stripAccents(candidate.href || '').toLowerCase();

  if (!label && !hrefLower) {
    return { score: 0, matchedTerms: [] };
  }

  let score = 0;
  const matchedTerms: string[] = [];

  // Exact or substring phrase match
  for (const phrase of rawPhrases) {
    if (phrase.length >= 3 && label.includes(phrase)) {
      score += 45;
      matchedTerms.push(phrase);
    }
  }

  // Word-boundary keyword matches
  for (const kw of keywords) {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const wordRe = new RegExp(`\\b${escaped}\\b`, 'i');
    if (wordRe.test(label)) {
      score += kw === 'ia' || kw === 'ai' ? 36 : 22;
      matchedTerms.push(kw);
    } else if (kw.length >= 4 && label.includes(kw)) {
      score += 12;
      matchedTerms.push(kw);
    }
    if (hrefLower && wordRe.test(hrefLower)) {
      score += 10;
    }
  }

  if (wantsAiSection) {
    if (/\b(modo ia|ai mode|seccion ia|ai studio)\b/i.test(label)) {
      score += 40;
    }
    if (/aimode|ai_mode|udm=50|tbm=ai/i.test(hrefLower)) {
      score += 35;
    }
  }

  if (wantsNewChat && /\b(new chat|nuevo chat|nueva conversacion)\b/i.test(label)) {
    score += 32;
  }

  // Role & tag priority
  if (candidate.role === 'tab' || candidate.role === 'button' || candidate.tag === 'button') {
    score += 6;
  }

  // Penalize auth/legal chrome unless explicitly requested
  const descLower = stripAccents(description).toLowerCase();
  const asksForLogin = /\b(login|iniciar sesion|sign in|acceder|cuenta)\b/.test(descLower);
  if (
    !asksForLogin &&
    /\b(iniciar sesion|sign in|log in|privacy|privacidad|terminos|terms|cookies|ayuda|help)\b/i.test(
      label
    )
  ) {
    score -= 40;
  }

  // Penalize overly long multi-paragraph container links
  if (label.length > 90) {
    score -= 18;
  }

  return {
    score: Math.max(0, score),
    matchedTerms: Array.from(new Set(matchedTerms)),
  };
}

export function detectWebPageBlockOrLogin(params: {
  url: string;
  title: string;
  bodyText: string;
  hasComposer?: boolean;
}): {
  blocked: boolean;
  kind: 'captcha' | 'cloudflare' | 'login' | 'none';
  reason?: string;
} {
  const urlLower = (params.url || '').toLowerCase();
  const titleLower = stripAccents(params.title || '').toLowerCase();
  const bodyLower = stripAccents((params.bodyText || '').slice(0, 4000)).toLowerCase();

  if (
    urlLower.includes('/sorry/index') ||
    urlLower.includes('google.com/sorry') ||
    /recaptcha|no soy un robot|not a robot|unusual traffic|trafico inusual|automated queries|consultas automatizadas/.test(
      `${titleLower} ${bodyLower}`
    )
  ) {
    return {
      blocked: true,
      kind: 'captcha',
      reason:
        'La página web mostró una verificación anti-bot / reCAPTCHA desde la IP del servidor.',
    };
  }

  if (
    /just a moment|attention required|verify you are human|checking your browser|cloudflare/.test(
      `${titleLower} ${bodyLower}`
    ) &&
    !params.hasComposer
  ) {
    return {
      blocked: true,
      kind: 'cloudflare',
      reason:
        'El sitio activó una pantalla de verificación de navegador (Cloudflare / anti-bot).',
    };
  }

  const isAuthUrl =
    urlLower.includes('accounts.google.com') ||
    urlLower.includes('/auth/login') ||
    urlLower.includes('/signin') ||
    urlLower.includes('/login');

  if (isAuthUrl && !params.hasComposer) {
    return {
      blocked: true,
      kind: 'login',
      reason:
        'El sitio redirigió a una pantalla de inicio de sesión obligatoria sin cuadro de chat abierto.',
    };
  }

  if (
    !params.hasComposer &&
    /\b(iniciar sesion para continuar|sign in to continue|log in to continue|create your account|registrate para continuar)\b/.test(
      bodyLower
    )
  ) {
    return {
      blocked: true,
      kind: 'login',
      reason: 'El sitio solicita iniciar sesión antes de permitir enviar prompts.',
    };
  }

  return { blocked: false, kind: 'none' };
}

export function parseComputerGovernanceActions(text: string): ParsedPcAction[] {
  const actions: ParsedPcAction[] = [];
  if (!text || !text.trim()) return actions;

  const pushNormalized = (raw: Record<string, unknown>) => {
    const t = String(raw.type || raw.action || '').toLowerCase().trim();
    if (t === 'bash' || t === 'run_bash' || t === 'shell') {
      const cmd = typeof raw.command === 'string' ? raw.command.trim() : '';
      if (cmd) actions.push({ type: 'bash', command: cmd });
    } else if (t === 'host_exec' || t === 'host_system_control' || t === 'host') {
      const cmd = typeof raw.command === 'string' ? raw.command.trim() : '';
      if (cmd) actions.push({ type: 'host_exec', command: cmd });
    } else if (t === 'write_file' || t === 'write_workspace_file' || t === 'file') {
      const p = typeof raw.path === 'string' ? raw.path.trim() : '';
      const c = typeof raw.content === 'string' ? raw.content : '';
      if (p) actions.push({ type: 'write_file', path: p, content: c });
    } else if (t === 'present_media' || t === 'present_media_in_chat') {
      const p = typeof raw.path === 'string' ? raw.path.trim() : undefined;
      const yt = typeof raw.youtubeUrl === 'string' ? raw.youtubeUrl.trim() : undefined;
      const title = typeof raw.title === 'string' ? raw.title.trim() : undefined;
      if (p || yt) {
        actions.push({ type: 'present_media', path: p, youtubeUrl: yt, title });
      }
    } else if (t === 'memory' || t === 'memory_write') {
      const key = typeof raw.key === 'string' ? raw.key.trim() : '';
      const content = typeof raw.content === 'string' ? raw.content.trim() : '';
      if (key && content) {
        actions.push({
          type: 'memory',
          key,
          content,
          category: typeof raw.category === 'string' ? raw.category : 'web_llm',
        });
      }
    }
  };

  // 1. Explicit [PC_ACTION]{...}[/PC_ACTION] tags
  const tagRegex = /\[PC_ACTION\]\s*([\s\S]*?)\s*\[\/PC_ACTION\]/gi;
  let match: RegExpExecArray | null;
  while ((match = tagRegex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            pushNormalized(item as Record<string, unknown>);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        pushNormalized(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed JSON tag
    }
  }

  // 2. Explicit ```pc_action ... ``` fenced blocks
  const pcFenceRegex = /```pc_action\s*\n([\s\S]*?)```/gi;
  while ((match = pcFenceRegex.exec(text)) !== null) {
    try {
      const parsed = JSON.parse(match[1].trim());
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            pushNormalized(item as Record<string, unknown>);
          }
        }
      } else if (parsed && typeof parsed === 'object') {
        pushNormalized(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore malformed pc_action fence
    }
  }

  return actions;
}

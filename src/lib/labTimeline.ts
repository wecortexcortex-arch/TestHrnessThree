import type {
  LabIntelEntityKind,
  LabTaskLane,
  LabTimelineClip,
  ModelId,
  OrgAgentRole,
  WebLlmConfig,
} from '../types';
import { resolveRoleSandboxPolicy } from './cognitiveHarness';

const TIMELINE_COLORS: LabTimelineClip['colorToken'][] = [
  'blue',
  'emerald',
  'amber',
  'violet',
  'rose',
  'cyan',
];

export function isQaRole(
  role: Pick<OrgAgentRole, 'id' | 'title' | 'specialty' | 'sandboxTier'> & { tier?: number }
): boolean {
  if (role.sandboxTier === 'qa_auditor') return true;
  const policy = resolveRoleSandboxPolicy({
    id: role.id,
    title: role.title,
    tier: role.tier ?? 2,
    specialty: role.specialty,
    allowedTools: ['memory'],
  });
  return policy.tier === 'qa_auditor' || /\b(qa|auditor|calidad)\b/i.test(role.title);
}

export function normalizeTimelineClip(
  clip: LabTimelineClip,
  totalDurationSec: number
): LabTimelineClip {
  const safeTotal = Math.max(10, Math.round(totalDurationSec));
  if (clip.qaContinuous) {
    return {
      ...clip,
      startSec: 0,
      durationSec: safeTotal,
    };
  }
  const startSec = Math.max(0, Math.min(safeTotal - 2, Math.round(clip.startSec)));
  const maxDur = Math.max(2, safeTotal - startSec);
  const durationSec = Math.max(2, Math.min(maxDur, Math.round(clip.durationSec)));
  return {
    ...clip,
    startSec,
    durationSec,
  };
}

export function buildCapCutTimelineForTask(params: {
  orgChart: OrgAgentRole[];
  hiredRoles?: OrgAgentRole[];
  lanes: LabTaskLane[];
  totalDurationSec?: number;
}): { totalDurationSec: number; clips: LabTimelineClip[] } {
  const allRoles = [...params.orgChart, ...(params.hiredRoles || [])];
  const dedupedRoles: OrgAgentRole[] = [];
  const seenRoleIds = new Set<string>();
  for (const r of allRoles) {
    if (!seenRoleIds.has(r.id)) {
      seenRoleIds.add(r.id);
      dedupedRoles.push(r);
    }
  }

  const totalDurationSec = Math.max(
    20,
    Math.round(params.totalDurationSec || Math.max(40, dedupedRoles.length * 8))
  );

  const laneByRoleId = new Map<string, LabTaskLane>();
  for (const lane of params.lanes) {
    laneByRoleId.set(lane.roleId, lane);
  }

  const clips: LabTimelineClip[] = [];
  let colorIdx = 0;

  // Determine phase windows for non-QA roles
  const nonQaRoles = dedupedRoles.filter((r) => !isQaRole(r));
  const nonQaCount = Math.max(1, nonQaRoles.length);

  for (const role of dedupedRoles) {
    const lane = laneByRoleId.get(role.id);
    const employmentKind: 'base' | 'temporal' = role.employmentKind === 'temporal' ? 'temporal' : 'base';
    const colorToken = TIMELINE_COLORS[colorIdx % TIMELINE_COLORS.length];
    colorIdx += 1;

    if (isQaRole(role)) {
      clips.push({
        id: `clip_${role.id}`,
        roleId: role.id,
        roleName: role.name,
        roleTitle: role.title,
        employmentKind,
        startSec: 0,
        durationSec: totalDurationSec,
        phaseLabel: lane?.subtaskTitle || 'Supervisión QA continua (0s – fin)',
        qaContinuous: true,
        status: lane?.status || 'pendiente',
        colorToken: 'emerald',
      });
      continue;
    }

    const titleLower = `${role.title} ${role.specialty}`.toLowerCase();
    let startRatio = 0;
    let durRatio = 0.4;

    if (/director|orquest/.test(titleLower)) {
      startRatio = 0;
      durRatio = 0.85;
    } else if (/investig|mercado|fuente|seo|analista/.test(titleLower)) {
      startRatio = 0;
      durRatio = 0.35;
    } else if (/guion|voz|narraci|disen|arquitect|escena/.test(titleLower)) {
      startRatio = 0.2;
      durRatio = 0.45;
    } else if (/render|pipeline|c\+\+|python|editor|montaj|3d/.test(titleLower)) {
      startRatio = 0.42;
      durRatio = 0.5;
    } else {
      const idx = nonQaRoles.findIndex((x) => x.id === role.id);
      startRatio = Math.min(0.65, (idx / nonQaCount) * 0.65);
      durRatio = 0.35;
    }

    const startSec = Math.round(totalDurationSec * startRatio);
    const durationSec = Math.max(
      4,
      Math.min(totalDurationSec - startSec, Math.round(totalDurationSec * durRatio))
    );

    clips.push(
      normalizeTimelineClip(
        {
          id: `clip_${role.id}`,
          roleId: role.id,
          roleName: role.name,
          roleTitle: role.title,
          employmentKind,
          startSec,
          durationSec,
          phaseLabel:
            lane?.subtaskTitle ||
            (employmentKind === 'temporal' ? 'Refuerzo temporal de carga' : role.specialty.slice(0, 42)),
          qaContinuous: false,
          status: lane?.status || 'pendiente',
          colorToken,
        },
        totalDurationSec
      )
    );
  }

  return { totalDurationSec, clips };
}

export interface TemporaryHireInput {
  id?: string;
  name: string;
  title: string;
  specialty: string;
  taskId: string;
  assignedModel: ModelId;
  webLlmConfig?: WebLlmConfig;
}

export function createTemporaryTaskRole(input: TemporaryHireInput): OrgAgentRole {
  const id =
    input.id ||
    `temp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  return {
    id,
    name: input.name.trim() || 'Especialista Contratado',
    title: input.title.trim() || 'Refuerzo Temporal de Tarea',
    department: 'Contratación Temporal por Tarea',
    reportsToRoleId: null,
    tier: 2,
    specialty: input.specialty.trim() || 'Aceleración paralela de subtareas en línea de tiempo',
    assignedModel: input.assignedModel,
    ...(input.webLlmConfig ? { webLlmConfig: input.webLlmConfig } : {}),
    systemPrompt: `Rol contratado temporalmente para la tarea ${input.taskId}: ${input.specialty}. Entrega artefactos concretos dentro de tu ventana de tiempo en la línea de tiempo y coordina con QA continuo.`,
    allowedTools: ['bash', 'memory', 'mcp'],
    connectors: ['Timeline Task Bus', 'QA Auditor Continuo'],
    validationCriteria: ['Entregable verificado dentro de la ventana de tiempo asignada'],
    status: 'listo',
    deliverablesCount: 0,
    employmentKind: 'temporal',
    hiredForTaskId: input.taskId,
    experienceLevel: 'competente',
    experiencePoints: 5,
  };
}

export interface ExtractedContactIntelResult {
  kind: LabIntelEntityKind;
  name: string;
  email?: string;
  phone?: string;
  channelName?: string;
  subscribersCount?: string;
  socialHandle?: string;
  website?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  verifiedFields: string[];
  missingContactFields: string[];
  needsExtraSearch: boolean;
}

const IGNORED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'test.com',
  'sentry.io',
  'w3.org',
  'schema.org',
]);

export function extractVerifiedSourceContacts(params: {
  rawText: string;
  sourceUrl?: string;
  sourceTitle?: string;
  kind?: LabIntelEntityKind;
  fallbackName?: string;
}): ExtractedContactIntelResult {
  const text = params.rawText || '';
  const url = (params.sourceUrl || '').trim();
  const title = (params.sourceTitle || '').trim();

  // Detect emails strictly present in text
  const emailMatches = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
  const validEmail = emailMatches.find((em) => {
    const lower = em.toLowerCase();
    const domain = lower.split('@')[1] || '';
    if (IGNORED_EMAIL_DOMAINS.has(domain)) return false;
    if (/^(noreply|no-reply|donotreply)@/.test(lower)) return false;
    if (/\.(png|jpg|jpeg|svg|webp|gif)$/i.test(lower)) return false;
    return true;
  });

  // Detect real phone numbers (8-15 digits with separator/country code, avoiding bare years/timestamps)
  const phoneCandidates =
    text.match(/(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]?\d{3,4}(?:[\s.-]?\d{2,4})?/g) ||
    [];
  const validPhone = phoneCandidates
    .map((p) => p.trim())
    .find((p) => {
      const digits = p.replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 15) return false;
      // Reject date patterns like 2026-12-09 or 10:35:16
      if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return false;
      return true;
    });

  // Subscribers count
  const subMatch = text.match(
    /(\d+(?:[.,]\d+)?\s*(?:[KMBkmb]|mil|millones?)?)\s+(?:de\s+)?(?:suscriptores|subscribers|subs)\b/i
  );
  const subscribersCount = subMatch ? subMatch[1].trim() : undefined;

  // Channel or author name
  const channelMatch = text.match(
    /(?:canal|channel|uploader)\s*:\s*([^\n|•]{2,70})/i
  );
  const authorMatch = text.match(
    /(?:autor|author|creador|creator|escrito por|written by)\s*:\s*([^\n|•]{2,70})/i
  );
  const handleMatch = text.match(/(?:^|\s)(@[a-zA-Z0-9_.-]{3,35})\b/);

  const channelName = channelMatch ? channelMatch[1].trim() : undefined;
  const authorName = authorMatch ? authorMatch[1].trim() : undefined;
  const socialHandle = handleMatch ? handleMatch[1].trim() : undefined;

  let website: string | undefined;
  if (url) {
    try {
      website = new URL(url).origin;
    } catch {
      // ignore invalid url
    }
  }

  const inferredKind: LabIntelEntityKind =
    params.kind ||
    (/youtube\.com|youtu\.be/i.test(url)
      ? channelName
        ? 'canal'
        : 'video'
      : authorName
        ? 'articulo'
        : 'competidor');

  const resolvedName =
    authorName ||
    channelName ||
    params.fallbackName ||
    title ||
    (website ? website.replace(/^https?:\/\//, '') : 'Fuente investigada');

  const verifiedFields: string[] = [];
  if (resolvedName) verifiedFields.push('name');
  if (validEmail) verifiedFields.push('email');
  if (validPhone) verifiedFields.push('phone');
  if (channelName) verifiedFields.push('channelName');
  if (subscribersCount) verifiedFields.push('subscribersCount');
  if (socialHandle) verifiedFields.push('socialHandle');
  if (url) verifiedFields.push('sourceUrl');

  const missingContactFields: string[] = [];
  if (!validEmail) missingContactFields.push('email');
  if (!validPhone) missingContactFields.push('phone');
  if ((inferredKind === 'canal' || inferredKind === 'video') && !subscribersCount) {
    missingContactFields.push('subscribersCount');
  }

  return {
    kind: inferredKind,
    name: resolvedName.slice(0, 120),
    ...(validEmail ? { email: validEmail } : {}),
    ...(validPhone ? { phone: validPhone } : {}),
    ...(channelName ? { channelName } : {}),
    ...(subscribersCount ? { subscribersCount } : {}),
    ...(socialHandle ? { socialHandle } : {}),
    ...(website ? { website } : {}),
    ...(url ? { sourceUrl: url } : {}),
    ...(title ? { sourceTitle: title } : {}),
    verifiedFields,
    missingContactFields,
    needsExtraSearch: !validEmail || !validPhone,
  };
}

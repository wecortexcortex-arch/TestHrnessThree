import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildCapCutTimelineForTask,
  createTemporaryTaskRole,
  extractVerifiedSourceContacts,
  isQaRole,
  normalizeTimelineClip,
} from './labTimeline';
import { buildWebRetryStrategies } from './strategyAdjuster';
import {
  addLabIntelRelation,
  appendLabChatMessage,
  getLabIsolatedState,
  listLabIntel,
  listLabMemories,
  recordLabRoleToolUsage,
  upsertLabIntelEntity,
  upsertLabMemory,
} from '../../server/labMemoryStore';
import { listMemories } from '../../server/storage';
import type { OrgAgentRole } from '../types';

function makeRole(overrides: Partial<OrgAgentRole>): OrgAgentRole {
  return {
    id: overrides.id || 'role_1',
    name: overrides.name || 'Agente Uno',
    title: overrides.title || 'Investigador',
    department: overrides.department || 'Investigación',
    reportsToRoleId: null,
    tier: overrides.tier || 2,
    specialty: overrides.specialty || 'Análisis técnico',
    assignedModel: overrides.assignedModel || 'gemini-4-hydrogen',
    systemPrompt: 'Ejecuta con precisión.',
    allowedTools: ['bash', 'memory'],
    connectors: ['Tablero'],
    validationCriteria: ['ok'],
    status: 'listo',
    deliverablesCount: 0,
    employmentKind: overrides.employmentKind || 'base',
    ...overrides,
  };
}

test('buildCapCutTimelineForTask keeps QA spanning 0s..end continuously and stamps base vs temporal', () => {
  const baseAnalyst = makeRole({
    id: 'role_research',
    name: 'Sofía',
    title: 'Investigadora de Mercado',
    employmentKind: 'base',
  });
  const qaRole = makeRole({
    id: 'role_qa',
    name: 'Valeria',
    title: 'Auditora QA de Calidad',
    sandboxTier: 'qa_auditor',
    employmentKind: 'base',
  });
  const tempRole = createTemporaryTaskRole({
    id: 'temp_osint_1',
    name: 'Refuerzo OSINT',
    title: 'Investigador Temporal de Fuentes',
    specialty: 'Extraer correos y canales',
    taskId: 'task_demo',
    assignedModel: 'gemini-4-hydrogen',
  });

  assert.equal(isQaRole(qaRole), true);
  assert.equal(isQaRole(baseAnalyst), false);
  assert.equal(tempRole.employmentKind, 'temporal');
  assert.equal(tempRole.hiredForTaskId, 'task_demo');

  const built = buildCapCutTimelineForTask({
    orgChart: [baseAnalyst, qaRole],
    hiredRoles: [tempRole],
    lanes: [],
    totalDurationSec: 60,
  });

  assert.equal(built.totalDurationSec, 60);
  const qaClip = built.clips.find((c) => c.roleId === qaRole.id);
  const tempClip = built.clips.find((c) => c.roleId === tempRole.id);

  assert.ok(qaClip);
  assert.equal(qaClip.qaContinuous, true);
  assert.equal(qaClip.startSec, 0);
  assert.equal(qaClip.durationSec, 60);

  // Even attempting to shrink QA clip via normalizeTimelineClip keeps it continuous 0..total
  const normalizedQa = normalizeTimelineClip(
    { ...qaClip, startSec: 12, durationSec: 8 },
    60
  );
  assert.equal(normalizedQa.startSec, 0);
  assert.equal(normalizedQa.durationSec, 60);

  assert.ok(tempClip);
  assert.equal(tempClip.employmentKind, 'temporal');
  assert.ok(tempClip.startSec >= 0 && tempClip.startSec + tempClip.durationSec <= 60);
});

test('extractVerifiedSourceContacts captures real contacts and never fabricates missing fields', () => {
  const rich = extractVerifiedSourceContacts({
    rawText: [
      'Canal: Ciencia Visual 3D',
      '1.4M suscriptores',
      'Contacto prensa: prensa@cienciavisual.org',
      'Teléfono: +34 612 345 678',
      '@cienciavisual3d',
    ].join('\n'),
    sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    sourceTitle: 'Video sobre sinapsis neuronal',
  });

  assert.equal(rich.kind, 'canal');
  assert.equal(rich.channelName, 'Ciencia Visual 3D');
  assert.equal(rich.subscribersCount, '1.4M');
  assert.equal(rich.email, 'prensa@cienciavisual.org');
  assert.equal(rich.phone, '+34 612 345 678');
  assert.equal(rich.socialHandle, '@cienciavisual3d');
  assert.equal(rich.needsExtraSearch, false);

  const sparse = extractVerifiedSourceContacts({
    rawText: 'Artículo del 2026-12-09 sin correo real, solo demo@example.com publicado en web.',
    sourceUrl: 'https://blog-ciencia.example/articulo',
    sourceTitle: 'Neuronas artificiales',
    fallbackName: 'Autor Real',
  });

  assert.equal(sparse.email, undefined);
  assert.equal(sparse.phone, undefined);
  assert.equal(sparse.needsExtraSearch, true);
  assert.ok(sparse.missingContactFields.includes('email'));
  assert.ok(sparse.missingContactFields.includes('phone'));
});

test('buildWebRetryStrategies adapts cleanly for firefox, chromium, and auto modes', () => {
  const firefoxPlan = buildWebRetryStrategies({
    initialUrl: 'https://www.google.com/',
    description: 'ir a la seccion IA',
    userPrompt: 'hola',
    browserEngine: 'firefox',
  });
  assert.equal(firefoxPlan[0].engine, 'firefox');
  assert.ok(firefoxPlan.some((s) => s.engine === 'chromium'));

  const chromiumPlan = buildWebRetryStrategies({
    initialUrl: 'https://chatgpt.com/',
    description: 'nuevo chat',
    userPrompt: 'explica adn',
    browserEngine: 'chromium',
  });
  assert.equal(chromiumPlan[0].engine, 'chromium');
  assert.equal(chromiumPlan.every((s) => s.engine === 'chromium'), true);
});

test('Lab memory, CRM, role expertise, and chat are 100% isolated per labId and separate from global console', async (t) => {
  const labA = `test_iso_a_${Date.now().toString(36)}`;
  const labB = `test_iso_b_${Date.now().toString(36)}`;
  const labsDirA = path.resolve(process.cwd(), '.agent-data', 'labs', labA);
  const labsDirB = path.resolve(process.cwd(), '.agent-data', 'labs', labB);

  t.after(() => {
    fs.rmSync(labsDirA, { recursive: true, force: true });
    fs.rmSync(labsDirB, { recursive: true, force: true });
  });

  const globalBeforeCount = listMemories().length;

  await upsertLabMemory(labA, {
    key: 'estrategia_exclusiva_a',
    category: 'negocio',
    content: 'Solo visible dentro del Laboratorio A',
    tags: ['aislado'],
  });
  await appendLabChatMessage(labA, {
    id: 'msg_a_1',
    role: 'user',
    content: 'Mensaje privado Lab A',
    createdAt: new Date().toISOString(),
  });

  const entAuthor = await upsertLabIntelEntity(labA, {
    kind: 'creador',
    name: 'Dra. Elena Ríos',
    email: 'elena.rios@neurociencia.es',
    sourceUrl: 'https://neurociencia.es/articulo-1',
  });
  const entVideo = await upsertLabIntelEntity(labA, {
    kind: 'canal',
    name: 'Canal Neuro3D',
    channelName: 'Neuro3D',
    subscribersCount: '280K',
    phone: '+52 55 1234 5678',
  });
  await addLabIntelRelation(labA, {
    fromEntityId: entAuthor.id,
    toEntityId: entVideo.id,
    relationType: 'creador_de',
  });

  await recordLabRoleToolUsage(
    labA,
    {
      id: 'role_render',
      name: 'Carlos',
      title: 'Especialista 3D',
      employmentKind: 'base',
      knownTools: [],
      experiencePoints: 1,
    },
    'run_bash',
    true,
    'ffmpeg -version'
  );

  // Verify global Consola Agente memories were untouched
  assert.equal(listMemories().length, globalBeforeCount);

  // Verify Lab B sees nothing from Lab A
  assert.equal(listLabMemories(labB).length, 0);
  assert.equal(listLabIntel(labB).entities.length, 0);
  const stateB = getLabIsolatedState(labB);
  assert.equal(stateB.chatMessages.length, 0);
  assert.equal(stateB.roleExpertise.length, 0);

  // Verify Lab A sees all its isolated state cleanly
  const stateA = getLabIsolatedState(labA);
  assert.equal(stateA.memories.length, 1);
  assert.equal(stateA.chatMessages.length, 1);
  assert.equal(stateA.intelEntities.length, 2);
  assert.equal(stateA.intelRelations.length, 1);
  assert.equal(stateA.roleExpertise.length, 1);
  assert.equal(stateA.roleExpertise[0].knownTools[0].name, 'run_bash');
});

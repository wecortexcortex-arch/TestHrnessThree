import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeOrgBottlenecks,
  buildLabAgentContextPrompt,
  buildTaskSubtasksForOrg,
  deriveTaskArchitectureBlueprint,
  evaluateTaskComplexity,
  planParallelExecutionWaves,
  validateSceneDeliverable,
} from './labEngine';
import type { CommChannel, LabEnterprise, LabScene, OrgAgentRole } from '../types';

test('evaluateTaskComplexity selects high/frontier DAG methodology for 3D multi-agent lab prompts', () => {
  const result = evaluateTaskComplexity(
    'Crear un laboratorio empresa para producir videos en 3D escena a escena con estudios de mercado, comentarios reales de la gente, organigrama de agentes expertos, canales anti cuellos de botella, validacion y asignaciones humanas en memoria tacita.',
    'local-qwen3.5-2b-heretic'
  );

  assert.ok(result.score >= 70, `Expected score >= 70, got ${result.score}`);
  assert.ok(result.tier === 'alta' || result.tier === 'frontera');
  assert.ok(
    result.methodology.code === 'pipeline_dag' ||
      result.methodology.code === 'multi_celula_consenso'
  );
  assert.equal(result.dimensions.length, 5);
  assert.ok(result.bottlenecksDetected.length >= 2);
});

test('evaluateTaskComplexity selects Lean Sprint Cell for simple low-complexity tasks', () => {
  const result = evaluateTaskComplexity('Escribe un resumen corto.', 'gemini-3.1-flash-lite');
  assert.ok(result.score < 50);
  assert.ok(result.tier === 'baja' || result.tier === 'media');
  assert.ok(
    result.methodology.code === 'celula_lineal' ||
      result.methodology.code === 'pod_estrellado'
  );
});

test('analyzeOrgBottlenecks detects excessive fan-in and orphan roles', () => {
  const roles: OrgAgentRole[] = [
    {
      id: 'dir',
      name: 'Director',
      title: 'Director',
      department: 'Dirección',
      reportsToRoleId: null,
      tier: 1,
      specialty: 'Orquestación',
      assignedModel: 'gemini-4-hydrogen',
      systemPrompt: 'Dirige',
      allowedTools: ['memory'],
      validationCriteria: ['Calidad'],
      status: 'listo',
      deliverablesCount: 0,
    },
    ...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => ({
      id,
      name: id,
      title: `Rol ${id}`,
      department: 'Ops',
      reportsToRoleId: 'dir',
      tier: 2,
      specialty: 'Ejecución',
      assignedModel: 'local-qwen3.5-2b-heretic' as const,
      systemPrompt: 'Ejecuta',
      allowedTools: ['bash' as const],
      validationCriteria: ['Salida'],
      status: 'listo' as const,
      deliverablesCount: 0,
    })),
  ];
  const channels: CommChannel[] = [
    {
      id: 'c1',
      name: 'Canal Central',
      purpose: 'Coordinar',
      protocol: 'handoff_validado',
      participantRoleIds: ['dir', 'a1', 'a2', 'a3', 'a4'],
      bottleneckMitigation: 'Contratos cortos',
      maxHopLatencyLabel: '< 2s',
    },
  ];

  const report = analyzeOrgBottlenecks(roles, channels);
  assert.equal(report.healthy, false);
  assert.equal(report.fanInWarnings.length, 1);
  assert.equal(report.fanInWarnings[0].directReports, 5);
  assert.deepEqual(report.orphanRoles, ['Rol a5']);
});

test('validateSceneDeliverable verifies artifacts + human assignment and buildLabAgentContextPrompt injects tacit memory', () => {
  const scene: LabScene = {
    id: 'sc1',
    index: 1,
    title: 'Apertura Celular 3D',
    durationSec: 8,
    visualObjective: 'Mostrar membrana 3D respirando en profundidad',
    cameraAnd3dSpec: 'Cámara 35mm dolly-in suave sobre 36 esferas orgánicas iluminadas',
    narrationScript: 'Cada célula viva resguarda una danza microscópica invisible al ojo humano.',
    assignedRoleId: 'role_3d',
    status: 'en_progreso',
    humanAssignment: {
      id: 'ha1',
      title: 'Aprobar paleta de apertura',
      instructions: 'Confirmar contraste en Safe Zone',
      assigneeLabel: 'Director Humano',
      status: 'completada',
      notes: 'Aprobado en prueba v1',
    },
    validationChecklist: [],
    artifactPaths: ['lab_3d/escena_01_preview.png'],
    updatedAt: '2026-12-08T00:00:00Z',
  };

  const vOk = validateSceneDeliverable(scene, ['lab_3d/escena_01_preview.png']);
  assert.equal(vOk.allTechnicalPassed, true);
  assert.equal(vOk.fullyValidated, true);

  const vMissing = validateSceneDeliverable(scene, []);
  assert.equal(vMissing.allTechnicalPassed, false);
  assert.equal(vMissing.fullyValidated, false);

  const fakeLab = {
    brand: { name: 'Studio Test', tagline: '3D real' },
    complexity: evaluateTaskComplexity('Video 3D con agentes y mercado'),
    tacitKnowledge: [
      {
        id: 't1',
        kind: 'error' as const,
        roleId: 'role_3d',
        roleName: 'Artista 3D',
        title: 'Evitar JSON largo en Qwen',
        learning: 'Scripts largos rompen el parser',
        mitigationOrReuse: 'Escribir scripts con heredoc corto en bash.',
        syncedGraphKey: 'tacito_qwen_heredoc',
        createdAt: '2026-12-08T00:00:00Z',
      },
    ],
  } as unknown as LabEnterprise;

  const prompt = buildLabAgentContextPrompt({
    lab: fakeLab,
    role: {
      id: 'role_3d',
      name: 'Maya 3D',
      title: 'Directora de Escena 3D',
      department: 'Render',
      reportsToRoleId: null,
      tier: 2,
      specialty: 'Iluminación procedural',
      assignedModel: 'local-qwen3.5-2b-heretic',
      systemPrompt: 'Genera scripts limpios.',
      allowedTools: ['bash'],
      validationCriteria: ['PNG generado'],
      status: 'listo',
      deliverablesCount: 1,
    },
    scene,
    recentMessages: [],
  });

  assert.match(prompt, /ERRORES HISTÓRICOS/);
  assert.match(prompt, /Evitar JSON largo en Qwen/);
  assert.match(prompt, /Apertura Celular 3D/);
});

test('planParallelExecutionWaves runs unified API or unified local roles in a single parallel wave and splits distinct local GGUFs', () => {
  const mkRole = (id: string, model: string): OrgAgentRole => ({
    id,
    name: `Agente ${id}`,
    title: id,
    department: 'Prod',
    reportsToRoleId: null,
    tier: 2,
    specialty: 'General',
    assignedModel: model,
    systemPrompt: 'Actúa',
    allowedTools: ['bash'],
    validationCriteria: ['Ok'],
    status: 'listo',
    deliverablesCount: 0,
  });

  // 1) All roles overridden to same API default model -> 1 wave HTTP concurrent
  const mixedRoles = [
    mkRole('role_director_estudio', 'gemini-4-hydrogen'),
    mkRole('role_mercado_sentimiento', 'gemini-3.1-flash-lite'),
    mkRole('role_arquitecta_3d', 'local-qwen3.5-2b-heretic'),
  ];
  const unifiedApi = planParallelExecutionWaves(mixedRoles, 'gemini-2.5-flash');
  assert.equal(unifiedApi.sameModelAllRoles, true);
  assert.equal(unifiedApi.sharedModelId, 'gemini-2.5-flash');
  assert.equal(unifiedApi.waves.length, 1);
  assert.equal(unifiedApi.waves[0].concurrencyMode, 'http_concurrent');
  assert.equal(unifiedApi.waves[0].roles.length, 3);

  // 2) All roles unified on single local model -> 1 wave llama continuous batching
  const unifiedLocal = planParallelExecutionWaves(mixedRoles, 'local-qwen3.5-2b-heretic');
  assert.equal(unifiedLocal.sameModelAllRoles, true);
  assert.equal(unifiedLocal.waves.length, 1);
  assert.equal(unifiedLocal.waves[0].concurrencyMode, 'llama_continuous_batching');

  // 3) Distinct local models -> split across 2 waves so llama-server stays consistent per wave
  const twoLocals = [
    mkRole('role_arquitecta_3d', 'local-qwen3.5-2b-heretic'),
    mkRole('role_pipeline_qwen', 'local-qwen2.5-1.5b'),
    mkRole('role_voz_audio', 'gemini-4-hydrogen'),
  ];
  const splitPlan = planParallelExecutionWaves(twoLocals);
  assert.equal(splitPlan.sameModelAllRoles, false);
  assert.equal(splitPlan.waves.length, 2);
  assert.equal(splitPlan.waves[0].roles.length, 2);
  assert.equal(splitPlan.waves[1].roles.length, 1);

  // 4) Subtask decomposition assigns isolated non-colliding file paths inside outputDir
  const lanes = buildTaskSubtasksForOrg({
    prompt: 'Genera un video 3D de agujeros negros',
    orgChart: mixedRoles,
    outputDir: 'lab_tasks/agujeros_negros',
    wavePlan: unifiedApi,
  });
  assert.equal(lanes.length, 3);
  const paths = new Set(lanes.map((l) => l.expectedArtifact));
  assert.equal(paths.size, 3);
  assert.ok(lanes.every((l) => l.expectedArtifact.startsWith('lab_tasks/agujeros_negros/')));
});

test('deriveTaskArchitectureBlueprint tailors org chart, connectors, and engineering to task complexity', () => {
  const lowPrompt = 'Escribe una nota breve.';
  const lowComp = evaluateTaskComplexity(lowPrompt);
  const lowArch = deriveTaskArchitectureBlueprint({
    problemStatement: lowPrompt,
    complexity: lowComp,
  });
  assert.equal(lowArch.orgChart.length, 3);
  assert.equal(lowArch.channels.length, 1);

  const highPrompt =
    'Producir video 9:16 estilo Kurzgesagt con Remotion WebGL, space-explainer, motion-prompt, Archive.org B-Roll, FFmpeg silenceremove y análisis de mercado y anti-patrones en memoria tácita.';
  const highComp = evaluateTaskComplexity(highPrompt);
  const highArch = deriveTaskArchitectureBlueprint({
    problemStatement: highPrompt,
    complexity: highComp,
    defaultModel: 'gemini-4-hydrogen',
  });
  assert.equal(highArch.orgChart.length, 6);
  assert.ok(highArch.orgChart.every((r) => (r.connectors?.length || 0) >= 2));
  assert.ok(highArch.orgChart.some((r) => r.connectors?.includes('Node.js / Remotion')));
  assert.ok(highArch.orgChart.some((r) => r.connectors?.includes('Archive.org API')));
  assert.equal(analyzeOrgBottlenecks(highArch.orgChart, highArch.channels).healthy, true);
});



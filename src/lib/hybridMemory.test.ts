import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TemporalConcurrencyError,
  buildAgentHandoffBrief,
  createEmptyHybridGraph,
  runDeterministicDreamConsolidation,
  upsertTemporalEdge,
  upsertTemporalNode,
} from './hybridMemory';

test('upsertTemporalNode creates, versions, and enforces optimistic concurrency', () => {
  const g0 = createEmptyHybridGraph('2026-12-08T10:00:00Z');
  const r1 = upsertTemporalNode(g0, {
    key: 'video_ebola',
    label: 'Video Ébola 48s',
    kind: 'artifact',
    summary: 'Renderizado inicial sin locución',
    state: 'pending',
    ownerAgent: 'gemini-4-hydrogen',
    tags: ['video', 'ebola'],
    nowIso: '2026-12-08T10:01:00Z',
  });
  assert.equal(r1.created, true);
  assert.equal(r1.node.version, 1);

  const r2 = upsertTemporalNode(r1.graph, {
    key: 'video_ebola',
    summary: 'Con voz en off en español mezclada',
    state: 'completed',
    expectedVersion: 1,
    ownerAgent: 'local-qwen3.5-2b-heretic',
    nowIso: '2026-12-08T10:02:00Z',
  });
  assert.equal(r2.created, false);
  assert.equal(r2.node.version, 2);
  assert.equal(r2.node.state, 'completed');

  // Stale expectedVersion=1 must throw TemporalConcurrencyError
  assert.throws(
    () =>
      upsertTemporalNode(r2.graph, {
        key: 'video_ebola',
        summary: 'Conflicto concurrente',
        expectedVersion: 1,
      }),
    TemporalConcurrencyError
  );
});

test('upsertTemporalEdge connects active nodes and avoids duplicates', () => {
  let g = createEmptyHybridGraph();
  g = upsertTemporalNode(g, { key: 'tts_engine', summary: 'Voz en off Gemini', kind: 'capability' }).graph;
  g = upsertTemporalNode(g, { key: 'video_final', summary: 'MP4 48s', kind: 'artifact' }).graph;

  const e1 = upsertTemporalEdge(g, {
    fromKeyOrId: 'tts_engine',
    toKeyOrId: 'video_final',
    relation: 'produces',
    note: 'Genera pista narrativa',
  });
  assert.equal(e1.created, true);
  assert.equal(e1.graph.edges.length, 1);

  const e2 = upsertTemporalEdge(e1.graph, {
    fromKeyOrId: 'tts_engine',
    toKeyOrId: 'video_final',
    relation: 'produces',
    weight: 0.95,
  });
  assert.equal(e2.created, false);
  assert.equal(e2.graph.edges.length, 1);
  assert.equal(e2.edge.weight, 0.95);
});

test('runDeterministicDreamConsolidation links shared tags, verifies workspace artifacts, and queues actions', () => {
  let g = createEmptyHybridGraph('2026-12-08T10:00:00Z');
  g = upsertTemporalNode(g, {
    key: 'short_ebola',
    label: 'Short Ébola MP4',
    kind: 'artifact',
    summary: 'Short vertical 9:16',
    state: 'pending',
    tags: ['ebola', 'audio'],
    metadata: { expectedFile: 'video_ebola_48s.mp4' },
  }).graph;
  g = upsertTemporalNode(g, {
    key: 'tarea_investigacion',
    label: 'Investigar mejoras',
    kind: 'task',
    summary: 'Buscar referencias recientes',
    state: 'pending',
    tags: ['audio'],
  }).graph;

  const res = runDeterministicDreamConsolidation({
    graph: g,
    workspaceFiles: ['video_ebola_celular/video_ebola_48s.mp4'],
    memories: [],
    trigger: 'idle',
    nowIso: '2026-12-08T10:05:00Z',
  });

  const shortNode = res.graph.nodes.find((n) => n.key === 'short_ebola');
  assert.equal(shortNode?.state, 'completed');
  assert.ok(res.log.edgesCreated >= 1);
  assert.ok(res.graph.dreamActions.some((a) => a.status === 'proposed'));
  const brief = buildAgentHandoffBrief(res.graph, []);
  assert.match(brief, /Grafo Temporal/);
  assert.match(brief, /short_ebola/);
});

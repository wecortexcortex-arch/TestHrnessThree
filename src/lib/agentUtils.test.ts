import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {
  extractGoogleDriveFileId,
  sanitizeWorkspacePath,
  buildMcpToolAlias,
  parseMcpToolAlias,
  jsonSchemaToGeminiSchema,
  geminiSchemaToStandardJsonSchema,
  filterMemoryEntries,
  isImageWorkspacePath,
  isVideoWorkspacePath,
  isRenderableWorkspaceMediaPath,
  buildToolCallSignature,
  tryParseToolArgsObject,
  normalizeAudioMimeType,
  appendTranscriptToPrompt,
  formatBytes,
  parseYouTubeInitialDataFromHtml,
  extractXmlFunctionCalls,
  stripToolMarkup,
  parseDuckDuckGoSearchHtml,
} from './agentUtils';
import type { MemoryEntry } from '../types';

test('extractGoogleDriveFileId extracts ID from /file/d/ links', () => {
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/file/d/1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV/view?usp=drive_link'),
    '1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'
  );
  assert.equal(
    extractGoogleDriveFileId('drive.google.com/file/d/1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV/view?usp=drive_link'),
    '1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'
  );
});

test('extractGoogleDriveFileId extracts ID from query strings and raw IDs', () => {
  assert.equal(
    extractGoogleDriveFileId('https://drive.google.com/uc?export=download&id=1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'),
    '1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'
  );
  assert.equal(
    extractGoogleDriveFileId('1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'),
    '1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV'
  );
  assert.equal(extractGoogleDriveFileId('https://example.com/file.zip'), null);
});

test('sanitizeWorkspacePath prevents directory traversal outside workspace root', () => {
  const root = path.resolve('/tmp/test-workspace');
  assert.equal(sanitizeWorkspacePath(root, 'notes/readme.md'), path.join(root, 'notes', 'readme.md'));
  assert.equal(sanitizeWorkspacePath(root, '/sub/file.txt'), path.join(root, 'sub', 'file.txt'));
  assert.throws(() => sanitizeWorkspacePath(root, '../etc/passwd'));
  assert.throws(() => sanitizeWorkspacePath(root, 'a/../../outside'));
  assert.throws(() => sanitizeWorkspacePath(root, 'video.mp4\n</subdir>'));
  assert.throws(() => sanitizeWorkspacePath(root, 'dir<tag>'));
});

test('MCP tool alias roundtrips safely', () => {
  const alias = buildMcpToolAlias('drive_sys_mcp', 'fetch_google_drive_file');
  assert.equal(alias, 'mcp__drive_sys_mcp__fetch_google_drive_file');
  assert.deepEqual(parseMcpToolAlias(alias), {
    serverId: 'drive_sys_mcp',
    toolName: 'fetch_google_drive_file',
  });
  assert.equal(parseMcpToolAlias('run_bash'), null);
});

test('jsonSchemaToGeminiSchema converts JSON schema to Gemini schema with non-empty object properties', () => {
  const emptyObj = jsonSchemaToGeminiSchema({ type: 'object', properties: {} });
  assert.equal(emptyObj.type, 'OBJECT');
  assert.ok(Object.keys(emptyObj.properties as Record<string, unknown>).length > 0);

  const complex = jsonSchemaToGeminiSchema({
    type: 'object',
    properties: {
      url: { type: 'string', description: 'URL de Drive' },
      tags: { type: 'array', items: { type: 'string' } },
    },
    required: ['url', 'nonexistent'],
  });
  assert.equal(complex.type, 'OBJECT');
  assert.deepEqual(complex.required, ['url']);
  assert.equal((complex.properties as Record<string, Record<string, unknown>>).tags.type, 'ARRAY');
});

test('geminiSchemaToStandardJsonSchema converts Gemini uppercase schema to lowercase JSON Schema', () => {
  const converted = geminiSchemaToStandardJsonSchema({
    type: 'OBJECT',
    properties: {
      command: { type: 'STRING', description: 'Comando' },
      timeoutMs: { type: 'INTEGER' },
      tags: { type: 'ARRAY', items: { type: 'STRING' } },
    },
    required: ['command'],
  });
  assert.equal(converted.type, 'object');
  const props = converted.properties as Record<string, Record<string, unknown>>;
  assert.equal(props.command.type, 'string');
  assert.equal(props.timeoutMs.type, 'integer');
  assert.equal(props.tags.type, 'array');
  assert.equal((props.tags.items as Record<string, unknown>).type, 'string');
  assert.deepEqual(converted.required, ['command']);
});

test('filterMemoryEntries filters by query and category', () => {
  const sample: MemoryEntry[] = [
    {
      id: '1',
      key: 'handoff_3d',
      category: 'proyecto',
      content: 'Video vertical 1080x1920 con Blender y NIH GLB',
      tags: ['blender', '3d'],
      source: 'agente',
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-07T00:00:00Z',
    },
    {
      id: '2',
      key: 'entorno_bash',
      category: 'sistema',
      content: 'Ubuntu Linux con Python 3 y curl',
      tags: ['linux'],
      source: 'sistema',
      createdAt: '2026-12-07T00:00:00Z',
      updatedAt: '2026-12-07T00:00:00Z',
    },
  ];
  assert.equal(filterMemoryEntries(sample, 'blender').length, 1);
  assert.equal(filterMemoryEntries(sample, '', 'sistema').length, 1);
  assert.equal(filterMemoryEntries(sample, 'blender', 'sistema').length, 0);
});

test('isImageWorkspacePath detects common raster and vector image extensions', () => {
  assert.equal(isImageWorkspacePath('dibujo.svg'), true);
  assert.equal(isImageWorkspacePath('renders/frame_01.PNG'), true);
  assert.equal(isImageWorkspacePath('sheet.jpg'), true);
  assert.equal(isImageWorkspacePath('README.md'), false);
  assert.equal(isImageWorkspacePath('script.py'), false);
});

test('normalizeAudioMimeType strips codec suffixes and falls back safely', () => {
  assert.equal(normalizeAudioMimeType('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(normalizeAudioMimeType('audio/ogg; codecs=opus'), 'audio/ogg');
  assert.equal(normalizeAudioMimeType('audio/x-wav'), 'audio/wav');
  assert.equal(normalizeAudioMimeType(''), 'audio/webm');
});

test('appendTranscriptToPrompt joins existing prompt and transcript cleanly', () => {
  assert.equal(appendTranscriptToPrompt('', 'hola mundo'), 'hola mundo');
  assert.equal(appendTranscriptToPrompt('Analiza esto:', '  ejecuta bash  '), 'Analiza esto: ejecuta bash');
  assert.equal(appendTranscriptToPrompt('Texto previo', '   '), 'Texto previo');
});

test('isVideoWorkspacePath detects mp4, webm, mov extensions', () => {
  assert.equal(isVideoWorkspacePath('render_final.mp4'), true);
  assert.equal(isVideoWorkspacePath('clip.WEBM'), true);
  assert.equal(isVideoWorkspacePath('dibujo.svg'), false);
});

test('tryParseToolArgsObject parses valid and slightly malformed JSON objects safely', () => {
  assert.deepEqual(tryParseToolArgsObject('{"command":"ls -la"}'), { command: 'ls -la' });
  assert.deepEqual(tryParseToolArgsObject('{"command":"echo 1",\n}'), { command: 'echo 1' });
  assert.deepEqual(tryParseToolArgsObject('{"content":"linea 1\nlinea 2"}'), {
    content: 'linea 1\nlinea 2',
  });
  assert.equal(tryParseToolArgsObject('{"content":"unterminated'), null);
});

test('formatBytes formats sizes predictably', () => {
  assert.equal(formatBytes(512), '512 B');
  assert.equal(formatBytes(2048), '2.0 KB');
  assert.equal(formatBytes(5 * 1024 * 1024), '5.0 MB');
});

test('isRenderableWorkspaceMediaPath detects both image and video extensions', () => {
  assert.equal(isRenderableWorkspaceMediaPath('escena_3d.mp4'), true);
  assert.equal(isRenderableWorkspaceMediaPath('frame.png'), true);
  assert.equal(isRenderableWorkspaceMediaPath('notas.md'), false);
});

test('buildToolCallSignature normalizes key order deterministically', () => {
  assert.equal(
    buildToolCallSignature('run_bash', { timeoutMs: 5000, command: 'ls' }),
    buildToolCallSignature('run_bash', { command: 'ls', timeoutMs: 5000 })
  );
  assert.notEqual(
    buildToolCallSignature('read_workspace_file', { path: 'a.txt' }),
    buildToolCallSignature('read_workspace_file', { path: 'b.txt' })
  );
});

test('parseYouTubeInitialDataFromHtml extracts video results cleanly', () => {
  const sampleHtml = `<html><head><script>var ytInitialData = {"contents":{"twoColumnSearchResultsRenderer":{"primaryContents":{"sectionListRenderer":{"contents":[{"itemSectionRenderer":{"contents":[{"videoRenderer":{"videoId":"abc123XYZ00","title":{"runs":[{"text":"Motor 3D en Python"}]},"ownerText":{"runs":[{"text":"Canal Tech"}]},"lengthText":{"simpleText":"4:20"},"shortViewCountText":{"simpleText":"12 K visualizaciones"},"publishedTimeText":{"simpleText":"hace 2 meses"}}}]}}]}}}}};</script></head></html>`;
  const parsed = parseYouTubeInitialDataFromHtml(sampleHtml, 5);
  assert.equal(parsed.length, 1);
  assert.deepEqual(parsed[0], {
    videoId: 'abc123XYZ00',
    title: 'Motor 3D en Python',
    url: 'https://www.youtube.com/watch?v=abc123XYZ00',
    channel: 'Canal Tech',
    duration: '4:20',
    views: '12 K visualizaciones',
    publishedText: 'hace 2 meses',
  });
  assert.deepEqual(parseYouTubeInitialDataFromHtml('<html>no data</html>'), []);
});

test('extractXmlFunctionCalls parses Qwen XML function calls cleanly', () => {
  const raw = `<tool_call><function=run_bash><parameter=command>echo ok</parameter><parameter=timeoutMs>5000</parameter></function></tool_call>`;
  assert.deepEqual(extractXmlFunctionCalls(raw), [
    { name: 'run_bash', args: { command: 'echo ok', timeoutMs: 5000 } },
  ]);
});

test('stripToolMarkup removes complete and truncated tool/function markup', () => {
  assert.equal(stripToolMarkup('<think>pensando</think>Hola<function=write_workspace_file'), 'Hola');
  assert.equal(stripToolMarkup('<function=write_workspace_file'), '');
});

test('parseDuckDuckGoSearchHtml extracts clean search results and decodes uddg URLs', () => {
  const sample = `
    <div class="result">
      <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fpypi.org%2Fproject%2Fedge-tts%2F&amp;rut=1">edge-tts · PyPI</a>
      <a class="result__snippet">Use Microsoft Edge online text-to-speech service from Python.</a>
    </div>
  `;
  const results = parseDuckDuckGoSearchHtml(sample, 5);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0], {
    title: 'edge-tts · PyPI',
    url: 'https://pypi.org/project/edge-tts/',
    snippet: 'Use Microsoft Edge online text-to-speech service from Python.',
    domain: 'pypi.org',
  });
});


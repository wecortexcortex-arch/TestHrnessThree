import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import {
  listAppSourceFiles,
  patchAppSourceFile,
  readAppSourceFile,
  sanitizeAppSourcePath,
} from '../../server/hotPatchTools';
import { executeToolCall } from '../../server/geminiAgent';
import {
  buildHostEmbodimentManifest,
  executeHostSystemControl,
  extractYouTubeVideoId,
} from '../../server/hostEmbodiment';
import {
  getExplicitMediaMimeType,
  probeWorkspaceMedia,
  transcodeVideoToBrowserMp4,
} from '../../server/mediaUtils';
import { WORKSPACE_DIR, ensureDirectories } from '../../server/storage';
import { authorizeRoleToolCall, resolveRoleSandboxPolicy } from './cognitiveHarness';

const execFileAsync = promisify(execFile);

test('getExplicitMediaMimeType maps video, audio and image extensions accurately', () => {
  assert.equal(getExplicitMediaMimeType('clip.mp4'), 'video/mp4');
  assert.equal(getExplicitMediaMimeType('clip.webm'), 'video/webm');
  assert.equal(getExplicitMediaMimeType('clip.mov'), 'video/quicktime');
  assert.equal(getExplicitMediaMimeType('voice.mp3'), 'audio/mpeg');
  assert.equal(getExplicitMediaMimeType('frame.png'), 'image/png');
});

test('probeWorkspaceMedia detects 0-byte MP4 and HTML disguised as MP4', async () => {
  ensureDirectories();
  const emptyRel = '__test_empty_media.mp4';
  const htmlRel = '__test_html_stub.mp4';
  const emptyFull = path.join(WORKSPACE_DIR, emptyRel);
  const htmlFull = path.join(WORKSPACE_DIR, htmlRel);

  try {
    fs.writeFileSync(emptyFull, Buffer.alloc(0));
    fs.writeFileSync(htmlFull, '<!doctype html><html><body>403 Blocked</body></html>', 'utf-8');

    const pEmpty = await probeWorkspaceMedia(emptyRel);
    assert.equal(pEmpty.exists, true);
    assert.equal(pEmpty.isZeroBytes, true);
    assert.equal(pEmpty.validMedia, false);

    const pHtml = await probeWorkspaceMedia(htmlRel);
    assert.equal(pHtml.exists, true);
    assert.equal(pHtml.looksLikeHtmlOrText, true);
    assert.equal(pHtml.validMedia, false);
  } finally {
    fs.rmSync(emptyFull, { force: true });
    fs.rmSync(htmlFull, { force: true });
  }
});

test('probeWorkspaceMedia flags incompatible mpeg4 MP4 and transcodeVideoToBrowserMp4 converts to H.264', async () => {
  ensureDirectories();
  const rel = '__test_mpeg4_compat.mp4';
  const full = path.join(WORKSPACE_DIR, rel);

  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=blue:s=320x240:d=1',
      '-c:v',
      'mpeg4',
      full,
    ]);

    const before = await probeWorkspaceMedia(rel);
    assert.equal(before.validMedia, true);
    assert.equal(before.videoCodec, 'mpeg4');
    assert.equal(before.browserCompatible, false);
    assert.equal(before.needsTranscode, true);

    const repaired = await transcodeVideoToBrowserMp4(rel);
    assert.equal(repaired.ok, true);
    assert.equal(repaired.probe.videoCodec, 'h264');
    assert.equal(repaired.probe.browserCompatible, true);
    assert.equal(repaired.probe.needsTranscode, false);
  } finally {
    fs.rmSync(full, { force: true });
  }
});

test('hotPatchTools enforces path boundaries and safely rolls back invalid TS patches', async () => {
  assert.throws(() => sanitizeAppSourcePath('.env'));
  assert.throws(() => sanitizeAppSourcePath('../etc/passwd'));
  assert.throws(() => sanitizeAppSourcePath('workspace/foo.ts'));

  const valid = sanitizeAppSourcePath('src/components/WorkspaceMediaPreview.tsx');
  assert.equal(valid.isFrontend, true);

  const searchRes = listAppSourceFiles({ query: 'streamMediaFileWithRanges', subdir: 'server' });
  assert.ok(searchRes.matches.length >= 1);

  const readRes = readAppSourceFile({ path: 'src/lib/agentUtils.ts', startLine: 1, endLine: 25 });
  assert.ok(readRes.numberedContent.includes('1: import path'));

  // Test automatic TypeScript rollback when patch introduces syntax/type error
  const targetRel = 'src/lib/agentUtils.ts';
  const original = fs.readFileSync(path.resolve(process.cwd(), targetRel), 'utf-8');
  const badPatch = await patchAppSourceFile({
    path: targetRel,
    searchText: 'export function extractGoogleDriveFileId(input: string): string | null {',
    replaceText: 'export function extractGoogleDriveFileId(input: string): BROKEN_TYPE_XYZ {',
    reason: 'test rollback',
  });
  assert.equal(badPatch.ok, false);
  assert.equal(badPatch.rolledBack, true);
  assert.equal(fs.readFileSync(path.resolve(process.cwd(), targetRel), 'utf-8'), original);
  if (badPatch.backupPath) {
    fs.rmSync(path.resolve(process.cwd(), badPatch.backupPath), { force: true });
  }
});

test('sandbox policies restrict app_patch_source to orchestrator/workspace_sandbox only', () => {
  const qaPolicy = resolveRoleSandboxPolicy({
    id: 'qa_1',
    title: 'Auditor QA',
    specialty: 'Auditoría',
    allowedTools: ['bash'],
    tier: 2,
  });
  const qaAuth = authorizeRoleToolCall(qaPolicy, 'app_patch_source', {
    path: 'server.ts',
    searchText: 'a',
    replaceText: 'b',
  });
  assert.equal(qaAuth.allowed, false);

  const devPolicy = resolveRoleSandboxPolicy({
    id: 'dev_1',
    title: 'Ingeniero Fullstack',
    specialty: 'Desarrollo',
    allowedTools: ['bash', 'mcp'],
    tier: 2,
  });
  const devAuth = authorizeRoleToolCall(devPolicy, 'app_patch_source', {
    path: 'src/components/ChatWorkspace.tsx',
    searchText: 'a',
    replaceText: 'b',
  });
  assert.equal(devAuth.allowed, true);
});

test('buildHostEmbodimentManifest informs LLM of app residence, OS/WM, chat semantics, and computer hardware', () => {
  const full = buildHostEmbodimentManifest({ compact: false });
  assert.ok(full.includes('Consola Agente'));
  assert.ok(full.includes('present_media_in_chat'));
  assert.ok(full.includes('host_system_control'));
  assert.ok(full.includes('Gestor de ventanas'));
  assert.ok(full.includes('RAM'));
  assert.ok(full.includes('./workspace'));

  const compact = buildHostEmbodimentManifest({ compact: true });
  assert.ok(compact.includes('ChatWorkspace.tsx'));
  assert.ok(compact.includes('present_media_in_chat'));
  assert.ok(compact.includes('Gestor de ventanas'));
  assert.ok(compact.includes('RAM'));

  const webBrief = buildHostEmbodimentManifest({ webBrief: true });
  assert.ok(webBrief.includes('Consola Agente'));
  assert.ok(webBrief.includes('Gestor de ventanas'));
  assert.ok(webBrief.includes('./workspace'));
});

test('extractYouTubeVideoId parses watch, short, embed, and shorts URLs cleanly', () => {
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=Ss1Ps6OUifM'), 'Ss1Ps6OUifM');
  assert.equal(extractYouTubeVideoId('https://youtu.be/Ss1Ps6OUifM?t=12'), 'Ss1Ps6OUifM');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/shorts/Ss1Ps6OUifM'), 'Ss1Ps6OUifM');
  assert.equal(extractYouTubeVideoId('https://example.com/not-youtube'), null);
});

test('executeHostSystemControl inspects real computer and blocks secret exfiltration commands', async () => {
  const inspected = await executeHostSystemControl({ action: 'inspect' });
  assert.equal(inspected.ok, true);
  assert.ok(inspected.output.includes('Consola Agente'));

  const blocked = await executeHostSystemControl({ action: 'exec', command: 'cat .env' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.payload.blocked, true);

  const safeExec = await executeHostSystemControl({ action: 'exec', command: 'node -v' });
  assert.equal(safeExec.ok, true);
  assert.ok(safeExec.output.includes('v'));
});

test('present_media_in_chat creates YouTube embeds and validates workspace media files', async () => {
  const ytRes = await executeToolCall(
    'present_media_in_chat',
    {
      youtubeUrl: 'https://www.youtube.com/watch?v=Ss1Ps6OUifM',
      title: 'Ian Garry vs Carlos Prates',
    },
    new Map()
  );
  assert.equal(ytRes.ok, true);
  assert.equal(ytRes.embedItems?.[0]?.kind, 'youtube');
  assert.equal(ytRes.embedItems?.[0]?.youtubeId, 'Ss1Ps6OUifM');

  const missingRes = await executeToolCall(
    'present_media_in_chat',
    { path: '__nonexistent_clip__.mp4' },
    new Map()
  );
  assert.equal(missingRes.ok, false);
});


import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectDesktopAndWindowManager,
  detectHostProgramsAndIde,
  parseOsReleaseContent,
} from './hostEnvironment';
import {
  CognitiveFailureTracker,
  buildWebFailureEscalationPrompt,
  buildWebRetryStrategies,
} from './strategyAdjuster';

test('parseOsReleaseContent extracts Linux Mint and other distro metadata', () => {
  const mint = parseOsReleaseContent(`
NAME="Linux Mint"
VERSION="22 (Wilma)"
ID=linuxmint
ID_LIKE="ubuntu debian"
PRETTY_NAME="Linux Mint 22"
VERSION_ID="22"
  `);
  assert.equal(mint.prettyName, 'Linux Mint 22');
  assert.equal(mint.id, 'linuxmint');
  assert.equal(mint.versionId, '22');
  assert.equal(mint.distroLike, 'ubuntu debian');
});

test('detectDesktopAndWindowManager detects i3 on X11, Sway on Wayland, and headless containers', () => {
  const i3Env = detectDesktopAndWindowManager({
    env: {
      XDG_CURRENT_DESKTOP: 'i3',
      DISPLAY: ':0',
      XDG_SESSION_TYPE: 'x11',
      I3SOCK: '/run/user/1000/i3/ipc-socket.123',
    },
    processListText: '123 i3\n124 i3bar\n125 picom',
    platform: 'linux',
  });
  assert.equal(i3Env.isHeadless, false);
  assert.ok(i3Env.windowManager.includes('i3'));
  assert.equal(i3Env.displayServer, 'X11 (:0)');

  const swayEnv = detectDesktopAndWindowManager({
    env: {
      WAYLAND_DISPLAY: 'wayland-1',
      XDG_SESSION_TYPE: 'wayland',
      SWAYSOCK: '/run/user/1000/sway-ipc.sock',
    },
    processListText: '900 sway',
    platform: 'linux',
  });
  assert.equal(swayEnv.isHeadless, false);
  assert.ok(swayEnv.windowManager.includes('Sway'));
  assert.equal(swayEnv.displayServer, 'Wayland (wayland-1)');

  const headless = detectDesktopAndWindowManager({
    env: {},
    processListText: '1 node server.ts',
    platform: 'linux',
  });
  assert.equal(headless.isHeadless, true);
  assert.ok(headless.displayServer.toLowerCase().includes('headless'));
});

test('detectHostProgramsAndIde detects VS Code, OpenCode, Cline, and Cloud Run/Docker runtime', () => {
  const fullEnv = detectHostProgramsAndIde({
    env: {
      VSCODE_PID: '4321',
      TERM_PROGRAM: 'vscode',
      OPENCODE_SESSION_ID: 'oc-99',
      CLINE_TASK_ID: 'cl-1',
      K_SERVICE: 'consola-dev',
    },
    processListText: '100 code\n200 opencode\n300 cline',
    hasDockerEnv: true,
    appName: 'Consola Agente',
  });

  assert.ok(fullEnv.detectedPrograms.includes('Visual Studio Code'));
  assert.ok(fullEnv.detectedPrograms.includes('OpenCode'));
  assert.ok(fullEnv.detectedPrograms.includes('Cline'));
  assert.ok(fullEnv.containerOrCloud?.includes('Google Cloud Run'));
  assert.ok(fullEnv.summary.includes('Consola Agente'));
  assert.ok(fullEnv.summary.includes('OpenCode'));
});

test('CognitiveFailureTracker forces strategy pivot after consecutive or repeated failures', () => {
  const tracker = new CognitiveFailureTracker();

  const first = tracker.recordFailure({
    toolName: 'run_bash',
    signature: 'run_bash:ffmpeg -i bad.mp4',
    reason: 'Invalid data found',
    step: 0,
  });
  assert.equal(first.shouldPivot, false);

  const second = tracker.recordFailure({
    toolName: 'run_bash',
    signature: 'run_bash:ffmpeg -i bad.mp4',
    reason: 'Invalid data found again',
    step: 1,
  });
  assert.equal(second.shouldPivot, true);
  assert.ok(second.directive.includes('AJUSTE OBLIGATORIO DE ESTRATEGIA'));
  assert.ok(second.directive.includes('PROHIBIDO'));

  tracker.recordSuccess();
  const afterReset = tracker.recordFailure({
    toolName: 'web_search',
    signature: 'web_search:q',
    reason: 'timeout',
    step: 2,
  });
  assert.equal(afterReset.shouldPivot, false);
});

test('buildWebRetryStrategies builds multi-stage strategies and escalation prompt', () => {
  const googleStrategies = buildWebRetryStrategies({
    initialUrl: 'https://www.google.com/',
    description: 'ir a la seccion IA',
    userPrompt: 'hola',
  });
  assert.equal(googleStrategies.length, 3);
  assert.equal(googleStrategies[0].id, 'human_direct');
  assert.ok(googleStrategies[1].url.includes('udm=50'));
  assert.ok(googleStrategies[2].url.includes('gemini.google.com'));

  const esc = buildWebFailureEscalationPrompt({
    userPrompt: 'hola',
    attemptedStrategies: [
      { label: 'Estrategia 1', url: 'https://www.google.com/', reason: 'reCAPTCHA' },
    ],
    hostSummary: 'Linux Mint 22 | i3 | Consola Agente',
  });
  assert.ok(esc.includes('AJUSTE OBLIGATORIO DE ESTRATEGIA'));
  assert.ok(esc.includes('Linux Mint 22'));
  assert.ok(esc.includes('reCAPTCHA'));
});

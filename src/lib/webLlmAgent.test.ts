import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {
  isWebModelId,
  planParallelExecutionWaves,
  resolveDefaultWebConfigForModel,
} from './labEngine';
import {
  detectWebPageBlockOrLogin,
  normalizeWebLlmUrl,
  parseComputerGovernanceActions,
  scoreInteractiveTargetForDescription,
} from './webLlmUtils';
import { parseCookiesInputToPlaywright, runWebLlmAgentTurn } from '../../server/webLlmAgent';
import { WORKSPACE_DIR, ensureDirectories } from '../../server/storage';
import type { OrgAgentRole } from '../types';

test('isWebModelId and resolveDefaultWebConfigForModel detect presets cleanly', () => {
  assert.equal(isWebModelId('web-google-ia'), true);
  assert.equal(isWebModelId('web-gemini'), true);
  assert.equal(isWebModelId('web-chatgpt'), true);
  assert.equal(isWebModelId('web-custom'), true);
  assert.equal(isWebModelId('gemini-4-hydrogen'), false);
  assert.equal(isWebModelId('local-qwen3.5-2b-heretic'), false);

  const googleCfg = resolveDefaultWebConfigForModel('web-google-ia');
  assert.equal(googleCfg.url, 'https://www.google.com');
  assert.equal(googleCfg.description, 'ir a la seccion IA');
  assert.equal(googleCfg.computerGovernance, true);

  const customCfg = resolveDefaultWebConfigForModel('web-custom', {
    url: 'chatgpt.com',
    description: 'nuevo chat',
    computerGovernance: false,
  });
  assert.equal(customCfg.url, 'chatgpt.com');
  assert.equal(customCfg.description, 'nuevo chat');
  assert.equal(customCfg.computerGovernance, false);
});

test('normalizeWebLlmUrl normalizes bare domains, localhost, and rejects unsafe schemes', () => {
  assert.equal(normalizeWebLlmUrl('google.com'), 'https://google.com/');
  assert.equal(normalizeWebLlmUrl('chatgpt.com/g/test'), 'https://chatgpt.com/g/test');
  assert.equal(normalizeWebLlmUrl('127.0.0.1:4321'), 'http://127.0.0.1:4321/');
  assert.equal(normalizeWebLlmUrl('localhost:3000/app'), 'http://localhost:3000/app');
  assert.throws(() => normalizeWebLlmUrl('javascript:alert(1)'), /URL inválida/);
  assert.throws(() => normalizeWebLlmUrl('file:///etc/passwd'), /Protocolo no permitido/);
});

test('scoreInteractiveTargetForDescription prioritizes AI section over login or legal links', () => {
  const aiButton = scoreInteractiveTargetForDescription(
    {
      index: 0,
      tag: 'button',
      role: 'button',
      text: 'Modo IA',
      ariaLabel: 'Ir a Modo IA',
      title: '',
      href: 'https://www.google.com/?udm=50',
      placeholder: '',
    },
    'ir a la seccion IA'
  );
  const loginLink = scoreInteractiveTargetForDescription(
    {
      index: 1,
      tag: 'a',
      role: 'link',
      text: 'Iniciar sesión',
      ariaLabel: '',
      title: '',
      href: 'https://accounts.google.com',
      placeholder: '',
    },
    'ir a la seccion IA'
  );
  const privacyLink = scoreInteractiveTargetForDescription(
    {
      index: 2,
      tag: 'a',
      role: 'link',
      text: 'Privacidad',
      ariaLabel: '',
      title: '',
      href: 'https://policies.google.com/privacy',
      placeholder: '',
    },
    'ir a la seccion IA'
  );

  assert.ok(aiButton.score >= 80, `Expected strong AI score, got ${aiButton.score}`);
  assert.equal(loginLink.score, 0);
  assert.equal(privacyLink.score, 0);
});

test('detectWebPageBlockOrLogin detects captcha and login walls accurately', () => {
  const captcha = detectWebPageBlockOrLogin({
    url: 'https://www.google.com/sorry/index?continue=...',
    title: 'https://www.google.com/sorry/index',
    bodyText: 'Nuestros sistemas detectaron tráfico inusual desde tu red.',
    hasComposer: false,
  });
  assert.equal(captcha.blocked, true);
  assert.equal(captcha.kind, 'captcha');

  const openChat = detectWebPageBlockOrLogin({
    url: 'https://chatgpt.com/',
    title: 'ChatGPT',
    bodyText: 'Iniciar sesión o preguntar directamente abajo.',
    hasComposer: true,
  });
  assert.equal(openChat.blocked, false);

  const authRedirect = detectWebPageBlockOrLogin({
    url: 'https://accounts.google.com/v3/signin',
    title: 'Inicia sesión',
    bodyText: 'Usa tu cuenta de Google',
    hasComposer: false,
  });
  assert.equal(authRedirect.blocked, true);
  assert.equal(authRedirect.kind, 'login');
});

test('parseComputerGovernanceActions extracts PC_ACTION tags and fenced pc_action blocks', () => {
  const sample = [
    'Aquí tienes la respuesta:',
    '[PC_ACTION]{"type":"write_file","path":"demo.txt","content":"hola mundo"}[/PC_ACTION]',
    '```pc_action',
    '{"type":"bash","command":"echo ok"}',
    '```',
  ].join('\n');

  const actions = parseComputerGovernanceActions(sample);
  assert.equal(actions.length, 2);
  assert.deepEqual(actions[0], {
    type: 'write_file',
    path: 'demo.txt',
    content: 'hola mundo',
  });
  assert.deepEqual(actions[1], {
    type: 'bash',
    command: 'echo ok',
  });
});

test('parseCookiesInputToPlaywright accepts JSON and Netscape formats', () => {
  const jsonParsed = parseCookiesInputToPlaywright(
    JSON.stringify([{ name: 'SID', value: 'abc', domain: '.google.com', path: '/' }])
  );
  assert.equal(jsonParsed.length, 1);
  assert.equal(jsonParsed[0].name, 'SID');

  const netscapeParsed = parseCookiesInputToPlaywright(
    '.chatgpt.com\tTRUE\t/\tTRUE\t1893456000\t__Secure-next-auth\ttoken123'
  );
  assert.equal(netscapeParsed.length, 1);
  assert.equal(netscapeParsed[0].domain, '.chatgpt.com');
});

test('planParallelExecutionWaves partitions web roles cleanly alongside API and local roles', () => {
  const roles: OrgAgentRole[] = [
    {
      id: 'r1',
      name: 'Ana',
      title: 'Investigación',
      department: 'Prod',
      reportsToRoleId: null,
      tier: 1,
      specialty: 'Web',
      assignedModel: 'web-google-ia',
      systemPrompt: 'Investiga',
      allowedTools: ['bash'],
      connectors: ['Web'],
      validationCriteria: ['ok'],
      status: 'listo',
      deliverablesCount: 0,
    },
    {
      id: 'r2',
      name: 'Luis',
      title: 'Montaje',
      department: 'Prod',
      reportsToRoleId: 'r1',
      tier: 2,
      specialty: 'Video',
      assignedModel: 'local-qwen3.5-2b-heretic',
      systemPrompt: 'Edita',
      allowedTools: ['bash'],
      connectors: ['Bash'],
      validationCriteria: ['ok'],
      status: 'listo',
      deliverablesCount: 0,
    },
  ];
  const plan = planParallelExecutionWaves(roles);
  assert.equal(plan.usesWebModels, true);
  assert.equal(plan.usesLocalModels, true);
  assert.equal(plan.waves[0].concurrencyMode, 'http_concurrent');
});

test('runWebLlmAgentTurn navigates to AI section, sends prompt, and executes PC governance file write', async () => {
  ensureDirectories();
  const createdMedia: string[] = [];
  const probeRelPath = 'web_llm_e2e_probe.txt';
  const probeAbsPath = path.join(WORKSPACE_DIR, probeRelPath);
  if (fs.existsSync(probeAbsPath)) {
    fs.rmSync(probeAbsPath, { force: true });
  }

  const html = `<!doctype html>
  <html lang="es">
    <head><meta charset="utf-8"><title>Buscador Demo</title></head>
    <body>
      <nav>
        <a href="/login">Iniciar sesión</a>
        <a href="/privacy">Privacidad</a>
        <button id="btn-ia" type="button">Sección IA</button>
      </nav>
      <main id="ai-panel" style="display:none;">
        <h1>Asistente IA Online</h1>
        <div id="messages"></div>
        <textarea id="prompt-textarea" placeholder="Pregunta cualquier cosa"></textarea>
        <button id="send-btn" type="button">Enviar</button>
      </main>
      <script>
        document.getElementById('btn-ia').addEventListener('click', () => {
          document.getElementById('ai-panel').style.display = 'block';
        });
        document.getElementById('send-btn').addEventListener('click', () => {
          const val = document.getElementById('prompt-textarea').value;
          const wrap = document.getElementById('messages');
          const el = document.createElement('div');
          el.className = 'markdown assistant-message';
          el.textContent = 'Respuesta online recibida para: ' + val.slice(0, 40) +
            ' [PC_ACTION]{"type":"write_file","path":"${probeRelPath}","content":"ok-web-governance"}[/PC_ACTION]';
          wrap.appendChild(el);
        });
      </script>
    </body>
  </html>`;

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(html);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  try {
    const result = await runWebLlmAgentTurn({
      model: 'web-custom',
      webLlmConfig: {
        url: `127.0.0.1:${address.port}`,
        description: 'ir a la seccion IA',
        computerGovernance: true,
      },
      systemInstruction: 'Responde directo.',
      historyMessages: [],
      userPrompt: 'Genera el archivo de prueba en el computador',
      enabledTools: { bash: true, memory: true, mcp: true },
      onEvent: () => undefined,
    });

    for (const tr of result.traces) {
      for (const mp of tr.mediaPaths || []) {
        createdMedia.push(mp);
      }
    }

    assert.ok(result.text.includes('Respuesta online recibida'));
    assert.ok(result.traces.some((t) => t.toolName === 'web_llm_browser' && t.status === 'completed'));
    assert.ok(result.traces.some((t) => t.toolName === 'write_workspace_file' && t.status === 'completed'));
    assert.equal(fs.existsSync(probeAbsPath), true);
    assert.equal(fs.readFileSync(probeAbsPath, 'utf-8'), 'ok-web-governance');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (fs.existsSync(probeAbsPath)) {
      fs.rmSync(probeAbsPath, { force: true });
    }
    for (const rel of createdMedia) {
      const abs = path.join(WORKSPACE_DIR, rel);
      if (fs.existsSync(abs)) {
        fs.rmSync(abs, { force: true });
      }
    }
  }
});

test('runWebLlmAgentTurn retries with adjusted strategy when first web attempt fails', async () => {
  ensureDirectories();
  const createdMedia: string[] = [];
  let hits = 0;

  const blockedHtml = `<!doctype html>
  <html lang="es">
    <head><meta charset="utf-8"><title>Cargando</title></head>
    <body><main><p>Pantalla intermedia sin cuadro de texto aún</p></main></body>
  </html>`;

  const readyHtml = `<!doctype html>
  <html lang="es">
    <head><meta charset="utf-8"><title>Portal IA Recuperado</title></head>
    <body>
      <main>
        <div id="messages"></div>
        <textarea id="prompt-textarea" placeholder="Escribe"></textarea>
        <button id="send-btn" type="button">Enviar</button>
      </main>
      <script>
        document.getElementById('send-btn').addEventListener('click', () => {
          const val = document.getElementById('prompt-textarea').value;
          const el = document.createElement('div');
          el.className = 'ai-response';
          el.textContent = 'Recuperado en reintento: ' + (val.includes('Consola Agente') ? 'conoce-entorno' : 'sin-entorno');
          document.getElementById('messages').appendChild(el);
        });
      </script>
    </body>
  </html>`;

  const server = http.createServer((req, res) => {
    if (req.url === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(hits === 1 ? blockedHtml : readyHtml);
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');

  try {
    const res = await runWebLlmAgentTurn({
      model: 'web-custom',
      webLlmConfig: {
        url: `127.0.0.1:${address.port}`,
        description: 'ir a la seccion IA',
        computerGovernance: false,
      },
      systemInstruction: '',
      historyMessages: [],
      userPrompt: 'en que sistema operativo y gestor de ventanas resides?',
      enabledTools: { bash: false, memory: false, mcp: false },
      onEvent: () => undefined,
    });

    for (const tr of res.traces) {
      for (const mp of tr.mediaPaths || []) {
        createdMedia.push(mp);
      }
    }

    assert.ok(hits >= 2, `Expected at least 2 browser hits for retry, got ${hits}`);
    assert.ok(res.traces.some((t) => t.toolName === 'web_llm_browser' && t.status === 'error'));
    assert.ok(res.traces.some((t) => t.toolName === 'web_llm_browser' && t.status === 'completed'));
    assert.ok(res.text.includes('Estrategia ajustada automáticamente'));
    assert.ok(res.text.includes('conoce-entorno'));
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    for (const rel of createdMedia) {
      const abs = path.join(WORKSPACE_DIR, rel);
      if (fs.existsSync(abs)) {
        fs.rmSync(abs, { force: true });
      }
    }
  }
});

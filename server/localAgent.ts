import crypto from 'node:crypto';
import {
  buildToolCallSignature,
  extractXmlFunctionCalls,
  geminiSchemaToStandardJsonSchema,
  stripToolMarkup,
  tryParseToolArgsObject,
} from '../src/lib/agentUtils';
import type { ChatMessage, LocalModelId, ToolExecutionTrace } from '../src/types';
import {
  LOCAL_SHARED_SYSTEM_PREFIX,
  type RoleSandboxPolicy,
} from '../src/lib/cognitiveHarness';
import {
  buildToolDeclarations,
  classifyToolCategory,
  executeToolCall,
  type AgentEvent,
  type ToolExecutionOptions,
} from './geminiAgent';
import { buildAgentHandoffBrief } from '../src/lib/hybridMemory';
import { CognitiveFailureTracker } from '../src/lib/strategyAdjuster';
import { buildHostEmbodimentManifest } from './hostEmbodiment';
import {
  LOCAL_MODEL_CATALOG,
  ensureLocalLlmRunning,
  getLocalLlmEndpoint,
} from './localLlm';
import { listLabMemories, readLabGraph } from './labMemoryStore';
import { enterAgentRun, leaveAgentRun, readHybridGraph } from './memoryGraph';
import { listMemories } from './storage';

interface OpenAiToolCall {
  id?: string;
  type?: string;
  function?: {
    name?: string;
    arguments?: string;
  };
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

interface LlamaCompletionResponse {
  choices?: Array<{
    finish_reason?: string;
    message?: {
      role?: string;
      content?: string | null;
      tool_calls?: OpenAiToolCall[];
    };
  }>;
  error?: {
    message?: string;
  };
}

function parseToolArguments(raw: string | undefined): Record<string, unknown> {
  return tryParseToolArgsObject(raw) ?? {};
}

function extractInlineToolCalls(text: string): {
  cleanedText: string;
  calls: Array<{ name: string; args: Record<string, unknown> }>;
} {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const regex = /<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const rawBlock = match[1].trim();
    const parsed = tryParseToolArgsObject(rawBlock) as {
      name?: string;
      arguments?: Record<string, unknown> | string;
    } | null;
    if (parsed?.name) {
      const args =
        typeof parsed.arguments === 'string'
          ? parseToolArguments(parsed.arguments)
          : parsed.arguments && typeof parsed.arguments === 'object'
            ? parsed.arguments
            : {};
      calls.push({ name: String(parsed.name), args });
    }
  }
  let cleanedText = text.replace(regex, '');
  if (calls.length === 0 && cleanedText.includes('<function=')) {
    const xmlCalls = extractXmlFunctionCalls(cleanedText);
    calls.push(...xmlCalls);
  }
  cleanedText = stripToolMarkup(cleanedText);
  return { cleanedText, calls };
}

async function callLlamaCompletion(params: {
  endpoint: string;
  model: LocalModelId;
  messages: OpenAiMessage[];
  openAiTools: Array<{
    type: 'function';
    function: {
      name: string;
      description: string;
      parameters: Record<string, unknown>;
    };
  }>;
  maxTokens?: number;
  timeoutMs?: number;
  toolChoice?: 'auto' | 'required';
  onStatus: (message: string) => void;
}): Promise<LlamaCompletionResponse> {
  const sendRequest = async (
    msgs: OpenAiMessage[],
    includeTools: boolean,
    toolChoiceMode: 'auto' | 'required' = 'auto'
  ): Promise<{ ok: boolean; status: number; statusText: string; text: string }> => {
    const body: Record<string, unknown> = {
      model: params.model,
      messages: msgs,
      temperature: 0.25,
      repeat_penalty: 1.1,
      max_tokens: params.maxTokens ?? 1280,
      cache_prompt: true,
    };
    if (includeTools && params.openAiTools.length > 0) {
      body.tools = params.openAiTools;
      body.tool_choice = toolChoiceMode;
    }
    const res = await fetch(params.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(params.timeoutMs ?? 120000),
    });
    const text = await res.text().catch(() => '');
    return { ok: res.ok, status: res.status, statusText: res.statusText, text };
  };

  let resp = await sendRequest(params.messages, true, params.toolChoice ?? 'auto');
  if (!resp.ok) {
    console.warn(`[localAgent] llama-server HTTP ${resp.status} (toolChoice=${params.toolChoice ?? 'auto'}): ${resp.text.slice(0, 220)}`);
  }
  if (!resp.ok && params.toolChoice === 'required' && (resp.status === 400 || resp.status === 500)) {
    resp = await sendRequest(params.messages, true, 'auto');
  }

  // Recover automatically if llama-server's Jinja JSON tool-call parser throws HTTP 500
  if (
    !resp.ok &&
    resp.status === 500 &&
    (resp.text.includes('Failed to parse tool call') || resp.text.includes('parse_error'))
  ) {
    params.onStatus('Ajustando formato de herramienta del modelo local...');
    const primaryTool = params.openAiTools[0]?.function.name || 'write_workspace_file';
    const fallbackMessages: OpenAiMessage[] = [
      ...params.messages,
      {
        role: 'user',
        content: `Devuelve ÚNICAMENTE una etiqueta <tool_call>{"name":"${primaryTool}","arguments":{...}}</tool_call> en una línea, sin repetir texto ni comillas sin escapar.`,
      },
    ];
    const body: Record<string, unknown> = {
      model: params.model,
      messages: fallbackMessages,
      temperature: 0.2,
      repeat_penalty: 1.15,
      max_tokens: 450,
      cache_prompt: true,
    };
    const r2 = await fetch(params.endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(params.timeoutMs ?? 60000),
    });
    resp = { ok: r2.ok, status: r2.status, statusText: r2.statusText, text: await r2.text().catch(() => '') };
  }

  if (
    !resp.ok &&
    resp.status === 400 &&
    resp.text.includes('exceed_context_size_error')
  ) {
    params.onStatus('Compactando historial para ventana de contexto local...');
    const sys = params.messages[0]
      ? {
          ...params.messages[0],
          content:
            params.messages[0].content.length > 1400
              ? `${params.messages[0].content.slice(0, 1400)}...`
              : params.messages[0].content,
        }
      : undefined;
    const tail = params.messages.slice(-3).map((m) => ({
      ...m,
      content: m.content.length > 1600 ? `${m.content.slice(0, 1600)}...` : m.content,
    }));
    const trimmedMsgs = sys ? [sys, ...tail] : tail;
    resp = await sendRequest(trimmedMsgs, true);
  }

  if (!resp.ok) {
    throw new Error(
      `Error del servidor local llama-server (HTTP ${resp.status}): ${resp.text || resp.statusText}`
    );
  }

  const data = JSON.parse(resp.text) as LlamaCompletionResponse;
  if (data.error?.message) {
    throw new Error(`Error del modelo local: ${data.error.message}`);
  }
  return data;
}

export async function runLocalAgentTurn(params: {
  model: LocalModelId;
  systemInstruction: string;
  historyMessages: ChatMessage[];
  userPrompt: string;
  enabledTools: { bash: boolean; memory: boolean; mcp: boolean };
  allowedToolNames?: string[];
  sandboxPolicy?: RoleSandboxPolicy;
  scopedOutputDir?: string;
  isolatedLabId?: string;
  onSecurityBlock?: ToolExecutionOptions['onSecurityBlock'];
  onDelegate?: ToolExecutionOptions['onDelegate'];
  skipHandoffBrief?: boolean;
  skipDefaultToolPreamble?: boolean;
  requireToolOnFirstStep?: boolean;
  stopAfterToolSuccess?: boolean;
  maxSteps?: number;
  maxTokens?: number;
  handoffLimit?: number;
  completionTimeoutMs?: number;
  onEvent: (event: AgentEvent) => void;
}): Promise<{ text: string; traces: ToolExecutionTrace[] }> {
  enterAgentRun();
  try {
  const modelSpec = LOCAL_MODEL_CATALOG[params.model];
  params.onEvent({
    type: 'status',
    data: { message: `Preparando modelo local ${modelSpec.label}...` },
  });
  await ensureLocalLlmRunning(params.model, (msg) => {
    params.onEvent({ type: 'status', data: { message: msg } });
  });

  const sandboxAllowedSet = params.sandboxPolicy
    ? new Set(params.sandboxPolicy.allowedToolNames)
    : null;
  const requestedAllowed = params.allowedToolNames?.length
    ? sandboxAllowedSet
      ? params.allowedToolNames.filter((t) => sandboxAllowedSet.has(t))
      : params.allowedToolNames
    : params.sandboxPolicy
      ? params.sandboxPolicy.allowedToolNames
      : undefined;

  const { declarations, mcpMap } = buildToolDeclarations({
    ...params.enabledTools,
    allowedToolNames: requestedAllowed,
    isolatedLabId: params.isolatedLabId,
  });

  const wantsAudioVoiceover =
    /(voz\s+en\s+off|locuci[oó]n|tts|narraci[oó]n|narra|podcast|audio\s+de|mp3|wav)/i.test(
      params.userPrompt
    );

  const LOCAL_CORE_TOOLS = new Set([
    'run_bash',
    'host_system_control',
    'present_media_in_chat',
    'write_workspace_file',
    'read_workspace_file',
    'list_workspace_files',
    'repair_workspace_video',
    'app_list_source',
    'app_read_source',
    'app_patch_source',
    'inspect_accessibility_tree',
    'delegate_to_specialist',
    ...(wantsAudioVoiceover ? ['generate_voiceover_tts'] : []),
    ...(params.isolatedLabId ? ['lab_save_verified_intel'] : []),
    'memory_write',
    'memory_graph_upsert_node',
    'mcp__drive_sys_mcp__web_search',
    'mcp__drive_sys_mcp__search_youtube',
    'mcp__drive_sys_mcp__download_media_url',
  ]);
  const scopedToolSet = requestedAllowed?.length
    ? new Set(requestedAllowed)
    : LOCAL_CORE_TOOLS;
  const filteredDeclarations = requestedAllowed?.length
    ? declarations.filter((d) => d.name && scopedToolSet.has(d.name))
    : declarations.length > 18
      ? declarations.filter((d) => d.name && LOCAL_CORE_TOOLS.has(d.name))
      : declarations;

  const openAiTools = filteredDeclarations.map((decl) => {
    const rawDesc = decl.description || decl.name || 'tool';
    return {
      type: 'function' as const,
      function: {
        name: decl.name || 'tool',
        description: rawDesc.length > 120 ? `${rawDesc.slice(0, 117)}...` : rawDesc,
        parameters: geminiSchemaToStandardJsonSchema(
          decl.parameters as Record<string, unknown> | undefined
        ),
      },
    };
  });

  const handoffBrief = params.skipHandoffBrief
    ? ''
    : buildAgentHandoffBrief(
        params.isolatedLabId ? readLabGraph(params.isolatedLabId) : readHybridGraph(),
        params.isolatedLabId ? listLabMemories(params.isolatedLabId) : listMemories(),
        params.handoffLimit ?? 5
      );

  const sysText = params.systemInstruction.trim();
  const hasSharedPrefix = sysText.startsWith(LOCAL_SHARED_SYSTEM_PREFIX);

  const hostManifest = buildHostEmbodimentManifest({ compact: true });

  const systemContent = [
    hasSharedPrefix ? '' : LOCAL_SHARED_SYSTEM_PREFIX,
    hostManifest,
    sysText,
    handoffBrief ? `Memoria Híbrida (Grafo Temporal + Dreaming):\n${handoffBrief}` : '',
    params.skipDefaultToolPreamble
      ? ''
      : openAiTools.length > 0
        ? "Entorno real: tienes control del computador (`host_system_control`), Bash en ./workspace (`run_bash`), presentación directa en chat (`present_media_in_chat`), reparación de video (`repair_workspace_video`), parcheo en caliente (`app_list_source`/`app_read_source`/`app_patch_source`) y MCP (`web_search`, `search_youtube`, `download_media_url`).\nReglas estrictas:\n- Para mostrar un video/audio/imagen AQUÍ EN EL CHAT: nunca basta con escribir enlaces o texto Markdown; debes llamar a `present_media_in_chat` (con `path` en ./workspace o `youtubeUrl` si YouTube bloquea la descarga directa).\n- Si el usuario pide descargar y presentar un video de YouTube: 1) `search_youtube`, 2) `download_media_url`, 3) si descarga MP4 real verifica/presenta con `present_media_in_chat(path=...)`, o si YouTube devuelve bloqueo anti-bot llama de inmediato a `present_media_in_chat(youtubeUrl=...)` e informa la verdad.\n- NUNCA afirmes que un video está descargado si no llamaste `download_media_url` o si devolvió error/0 bytes."
        : 'No hay herramientas activas; responde únicamente con texto en español.',
  ]
    .filter(Boolean)
    .join('\n\n');

  const messages: OpenAiMessage[] = [{ role: 'system', content: systemContent }];

  for (const msg of params.historyMessages.slice(-6)) {
    if (!msg.content && msg.error) continue;
    messages.push({
      role: msg.role === 'user' ? 'user' : 'assistant',
      content: (msg.content || '').slice(0, 900),
    });
  }

  const boundedPrompt =
    params.userPrompt.length > 9000
      ? `${params.userPrompt.slice(0, 6200)}\n\n...[detalle intermedio compactado para ventana local]...\n\n${params.userPrompt.slice(-2500)}`
      : params.userPrompt;

  messages.push({ role: 'user', content: boundedPrompt });

  const traces: ToolExecutionTrace[] = [];
  const failureTracker = new CognitiveFailureTracker();
  const seenReadSignatures = new Set<string>();
  const readOnlyTools = new Set([
    'list_workspace_files',
    'read_workspace_file',
    'inspect_workspace_image',
    'mcp__drive_sys_mcp__system_diagnostics',
    'memory_list',
    'memory_search',
    'memory_graph_query',
  ]);
  const maxSteps = params.maxSteps ?? 10;
  let finalText = '';
  const endpoint = getLocalLlmEndpoint();
  const wantsVideoInChat =
    !params.stopAfterToolSuccess &&
    openAiTools.some((t) => t.function.name === 'present_media_in_chat') &&
    /(video|youtube|mp4|reproduc|mu[eé]str|pres[eé]nt|clip)/i.test(params.userPrompt);
  let forceRequiredNextStep = false;
  let guardrailNudges = 0;

  for (let step = 0; step < maxSteps; step++) {
    params.onEvent({
      type: 'status',
      data: {
        message:
          step === 0
            ? `Consultando ${modelSpec.label}...`
            : `Analizando resultados con ${modelSpec.label} (paso ${step + 1})...`,
      },
    });

    const useRequiredTool =
      (step === 0 && Boolean(params.requireToolOnFirstStep)) || forceRequiredNextStep;
    forceRequiredNextStep = false;

    let data: LlamaCompletionResponse;
    try {
      data = await callLlamaCompletion({
        endpoint,
        model: params.model,
        messages,
        openAiTools,
        maxTokens: params.maxTokens,
        timeoutMs: params.completionTimeoutMs,
        toolChoice: useRequiredTool ? 'required' : 'auto',
        onStatus: (message) => params.onEvent({ type: 'status', data: { message } }),
      });
    } catch (err) {
      if (traces.length === 0) {
        throw err;
      }
      const errMsg = err instanceof Error ? err.message : String(err);
      finalText = `Se ejecutaron ${traces.length} herramienta(s), pero el paso siguiente del modelo local se detuvo (${errMsg}). Revisa las trazas y los archivos generados en ./workspace.`;
      break;
    }

    const msg = data.choices?.[0]?.message;
    const rawContent = typeof msg?.content === 'string' ? msg.content : '';
    const structuredCalls = Array.isArray(msg?.tool_calls) ? msg.tool_calls : [];

    let toolInvocations: Array<{
      id: string;
      name: string;
      args: Record<string, unknown>;
      rawArgsStr: string;
    }> = [];

    if (structuredCalls.length > 0) {
      toolInvocations = structuredCalls.map((tc, idx) => {
        const fnName = tc.function?.name || 'unknown_tool';
        const rawArgsStr = tc.function?.arguments || '{}';
        return {
          id: tc.id || `call_${step}_${idx}`,
          name: fnName,
          args: parseToolArguments(rawArgsStr),
          rawArgsStr,
        };
      });
    } else if (rawContent.includes('<tool_call>') || rawContent.includes('<function=')) {
      const extracted = extractInlineToolCalls(rawContent);
      toolInvocations = extracted.calls.map((c, idx) => ({
        id: `call_inline_${step}_${idx}`,
        name: c.name,
        args: c.args,
        rawArgsStr: JSON.stringify(c.args),
      }));
    }

    if (toolInvocations.length > 0) {
      messages.push({
        role: 'assistant',
        content: rawContent.slice(0, 400),
        tool_calls: toolInvocations.map((t) => {
          const compactArgs =
            t.rawArgsStr.length > 400
              ? JSON.stringify({
                  ...t.args,
                  ...(typeof t.args.content === 'string'
                    ? { content: `[contenido escrito: ${t.args.content.length} caracteres]` }
                    : {}),
                  ...(typeof t.args.command === 'string' && t.args.command.length > 250
                    ? { command: `[comando bash ejecutado: ${t.args.command.length} caracteres]` }
                    : {}),
                })
              : t.rawArgsStr;
          return {
            id: t.id,
            type: 'function',
            function: {
              name: t.name,
              arguments: compactArgs,
            },
          };
        }),
      });

      let pendingStrategyDirective = '';
      for (const inv of toolInvocations) {
        const traceId = crypto.randomUUID();
        const category = classifyToolCategory(inv.name);
        const trace: ToolExecutionTrace = {
          id: traceId,
          toolName: inv.name,
          category,
          args: inv.args,
          status: 'running',
        };
        traces.push(trace);

        params.onEvent({
          type: 'tool_start',
          data: { trace },
        });

        const sig = buildToolCallSignature(inv.name, inv.args);
        const isDuplicateRead = readOnlyTools.has(inv.name) && seenReadSignatures.has(sig);
        if (readOnlyTools.has(inv.name)) {
          seenReadSignatures.add(sig);
        }

        const startedAt = Date.now();
        const result = isDuplicateRead
          ? {
              ok: true,
              summary: `Consulta omitida (ya ejecutada: ${inv.name})`,
              output:
                'Ya ejecutaste exactamente esta consulta en este turno. No la repitas: pasa directamente a crear/ejecutar el programa o responder al usuario.',
              payload: { deduplicated: true },
            }
          : await executeToolCall(inv.name, inv.args, mcpMap, {
              sandboxPolicy: params.sandboxPolicy,
              scopedOutputDir: params.scopedOutputDir,
              isolatedLabId: params.isolatedLabId,
              onSecurityBlock: params.onSecurityBlock,
              onDelegate: params.onDelegate,
            });
        const durationMs = Date.now() - startedAt;

        trace.status = result.ok ? 'completed' : 'error';
        trace.summary = result.summary;
        trace.output = result.output;
        trace.durationMs = durationMs;
        if (result.mediaPaths) {
          trace.mediaPaths = result.mediaPaths;
        }
        if (result.embedItems) {
          trace.embedItems = result.embedItems;
        }

        params.onEvent({
          type: 'tool_result',
          data: { trace },
        });

        if (result.ok) {
          failureTracker.recordSuccess();
        } else {
          const pivot = failureTracker.recordFailure({
            toolName: inv.name,
            signature: sig,
            reason: `${result.summary} ${result.output.slice(0, 120)}`,
            step,
          });
          if (pivot.shouldPivot) {
            pendingStrategyDirective = pivot.directive;
            params.onEvent({
              type: 'status',
              data: { message: pivot.summaryLabel },
            });
          }
        }

        let llmToolOutput = result.output;
        if (inv.name === 'run_bash' && llmToolOutput.startsWith('$ ')) {
          const exitMarkerIdx = llmToolOutput.indexOf('\n[stderr]\n');
          const exitCodeIdx = llmToolOutput.lastIndexOf('\n[exitCode:');
          if (exitMarkerIdx !== -1) {
            llmToolOutput = llmToolOutput.slice(exitMarkerIdx + 1);
          } else if (llmToolOutput.length > 500 && exitCodeIdx !== -1) {
            llmToolOutput = `${result.summary}\n${llmToolOutput.slice(Math.max(0, exitCodeIdx - 400))}`;
          }
        }
        const truncatedOutput =
          llmToolOutput.length > 1400
            ? `${llmToolOutput.slice(0, 1400)}\n...[salida truncada para ventana de contexto local]`
            : llmToolOutput;

        messages.push({
          role: 'tool',
          tool_call_id: inv.id,
          content: truncatedOutput,
        });
      }

      if (pendingStrategyDirective) {
        messages.push({
          role: 'user',
          content: pendingStrategyDirective,
        });
      }

      if (params.stopAfterToolSuccess) {
        const succeededArtifacts = traces.filter(
          (t) =>
            t.status === 'completed' &&
            (t.toolName === 'write_workspace_file' ||
              t.toolName === 'generate_voiceover_tts' ||
              t.toolName === 'run_bash')
        );
        if (succeededArtifacts.length > 0) {
          finalText = succeededArtifacts
            .map((t) => `${t.toolName}: ${t.summary || 'completado'}`)
            .join(' | ');
          break;
        }
      }
      continue;
    }

    const candidateText = stripToolMarkup(rawContent);
    if (wantsVideoInChat && guardrailNudges < 2) {
      const hasPresentedOrMedia = traces.some(
        (t) =>
          t.status === 'completed' &&
          ((t.embedItems && t.embedItems.length > 0) ||
            (t.mediaPaths && t.mediaPaths.length > 0))
      );
      if (!hasPresentedOrMedia) {
        const searchTrace = traces.find(
          (t) => t.toolName === 'mcp__drive_sys_mcp__search_youtube' && t.status === 'completed'
        );
        const downloadAttempted = traces.some(
          (t) => t.toolName === 'mcp__drive_sys_mcp__download_media_url'
        );
        const failedDownloadTrace = traces.find(
          (t) =>
            t.toolName === 'mcp__drive_sys_mcp__download_media_url' &&
            (t.status === 'error' ||
              /botBlocked|youtubeFallbackAvailable|Sign in to confirm|ENOENT|yt-dlp/i.test(
                t.output || ''
              ))
        );

        let extractedUrl = '';
        if (searchTrace?.output) {
          const urlMatch = searchTrace.output.match(/https:\/\/www\.youtube\.com\/watch\?v=[a-zA-Z0-9_-]{11}/);
          if (urlMatch) extractedUrl = urlMatch[0];
        }
        if (!extractedUrl && failedDownloadTrace?.args?.url) {
          extractedUrl = String(failedDownloadTrace.args.url);
        }

        if (failedDownloadTrace && extractedUrl) {
          guardrailNudges += 1;
          forceRequiredNextStep = true;
          messages.push({ role: 'assistant', content: candidateText.slice(0, 300) });
          messages.push({
            role: 'user',
            content: `Aún NO hay ningún reproductor visible aquí en el chat porque la descarga MP4 en servidor falló o fue bloqueada por YouTube. DEBES llamar ahora mismo a \`present_media_in_chat\` con \`youtubeUrl="${extractedUrl}"\` para incrustar el reproductor real en el chat.`,
          });
          continue;
        }

        if (searchTrace && !downloadAttempted && extractedUrl) {
          guardrailNudges += 1;
          forceRequiredNextStep = true;
          messages.push({ role: 'assistant', content: candidateText.slice(0, 300) });
          messages.push({
            role: 'user',
            content: `Solo buscaste el video, pero NO lo descargaste ni lo presentaste en el chat. Ejecuta \`mcp__drive_sys_mcp__download_media_url\` con \`url="${extractedUrl}"\` (y si YouTube bloquea la descarga en servidor, usa inmediatamente \`present_media_in_chat\`).`,
          });
          continue;
        }
      }
    }

    finalText = candidateText;
    break;
  }

  if (!finalText && traces.length > 0) {
    params.onEvent({
      type: 'status',
      data: { message: `Resumiendo resultados con ${modelSpec.label}...` },
    });
    try {
      const traceLines = traces
        .map(
          (t) =>
            `- ${t.toolName} [${t.status}]: ${t.summary || ''} | ${(t.output || '').slice(0, 240)}`
        )
        .join('\n');
      const summaryMsgs: OpenAiMessage[] = [
        {
          role: 'system',
          content:
            'Resume brevemente en español los resultados reales ejecutados sin inventar archivos ni pasos que fallaron.',
        },
        {
          role: 'user',
          content: `Solicitud: ${boundedPrompt.slice(0, 800)}\n\nResultados reales de herramientas:\n${traceLines}\n\nRedacta la respuesta final clara en español.`,
        },
      ];
      const summaryResp = await callLlamaCompletion({
        endpoint,
        model: params.model,
        messages: summaryMsgs,
        openAiTools: [],
        maxTokens: Math.min(480, params.maxTokens ?? 480),
        timeoutMs: params.completionTimeoutMs ?? 45000,
        onStatus: (message) => params.onEvent({ type: 'status', data: { message } }),
      });
      const summaryRaw = summaryResp.choices?.[0]?.message?.content;
      if (typeof summaryRaw === 'string') {
        finalText = stripToolMarkup(summaryRaw);
      }
    } catch {
      // keep safe deterministic summary below if fallback summary fails
    }
  }

  if (!finalText) {
    finalText =
      traces.length > 0
        ? `Se ejecutaron ${traces.length} herramienta(s): ${traces.map((t) => `${t.toolName} (${t.summary || t.status})`).join(', ')}.`
        : 'El modelo local devolvió una respuesta vacía.';
  }

  params.onEvent({
    type: 'assistant_text',
    data: { text: finalText },
  });

  return { text: finalText, traces };
  } finally {
    leaveAgentRun();
  }
}

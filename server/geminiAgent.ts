import {
  FunctionDeclaration,
  GoogleGenAI,
  Schema,
  Type,
  type Content,
  type Part,
} from '@google/genai';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildMcpToolAlias,
  filterMemoryEntries,
  isImageWorkspacePath,
  isRenderableWorkspaceMediaPath,
  isVideoWorkspacePath,
  jsonSchemaToGeminiSchema,
  normalizeAudioMimeType,
  parseMcpToolAlias,
  sanitizeWorkspacePath,
} from '../src/lib/agentUtils';
import {
  authorizeRoleToolCall,
  extractAccessibilityTreeFromHtml,
  sanitizeUntrustedSensoryInput,
  selectSensoryModality,
  type RoleSandboxPolicy,
} from '../src/lib/cognitiveHarness';
import {
  buildAgentHandoffBrief,
} from '../src/lib/hybridMemory';
import { CognitiveFailureTracker } from '../src/lib/strategyAdjuster';
import type {
  ChatEmbedMediaItem,
  ChatMessage,
  ModelId,
  TemporalEdgeRelation,
  TemporalNodeKind,
  TemporalNodeState,
  ToolExecutionTrace,
} from '../src/types';
import {
  listWorkspaceFiles,
  readWorkspaceFile,
  runBashCommand,
  writeWorkspaceFile,
} from './bashRunner';
import { triggerDreamCycle } from './dreamEngine';
import { callMcpTool, listAllConnectedMcpTools } from './mcpManager';
import {
  enterAgentRun,
  leaveAgentRun,
  mutateTemporalEdge,
  mutateTemporalNode,
  readHybridGraph,
  syncLegacyMemoryToGraph,
} from './memoryGraph';
import {
  WORKSPACE_DIR,
  deleteMemory,
  getMemoryByKey,
  listMemories,
  upsertMemory,
} from './storage';
import {
  addLabIntelRelation,
  deleteLabMemory,
  getLabMemoryByKey,
  listLabIntel,
  listLabMemories,
  mutateLabGraphEdge,
  mutateLabGraphNode,
  readLabGraph,
  syncLabMemoryToGraph,
  upsertLabIntelEntity,
  upsertLabMemory,
} from './labMemoryStore';
import { extractVerifiedSourceContacts } from '../src/lib/labTimeline';
import {
  listAppSourceFiles,
  patchAppSourceFile,
  readAppSourceFile,
} from './hotPatchTools';
import {
  buildHostEmbodimentManifest,
  executeHostSystemControl,
  extractYouTubeVideoId,
  fetchYouTubeOEmbedMetadata,
} from './hostEmbodiment';
import {
  probeWorkspaceMedia,
  transcodeVideoToBrowserMp4,
} from './mediaUtils';
import { generateVoiceoverFile, type GeminiTtsVoice } from './ttsGenerator';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Falta GEMINI_API_KEY en el entorno del servidor. Configúrala en el panel Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGeminiBetaClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'Falta GEMINI_API_KEY en el entorno del servidor. Configúrala en el panel Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function buildToolDeclarations(enabledTools: {
  bash: boolean;
  memory: boolean;
  mcp: boolean;
  allowedToolNames?: string[];
  isolatedLabId?: string;
}): {
  declarations: FunctionDeclaration[];
  mcpMap: Map<string, { serverId: string; serverName: string; toolName: string }>;
} {
  const declarations: FunctionDeclaration[] = [];
  const mcpMap = new Map<string, { serverId: string; serverName: string; toolName: string }>();

  // Always expose Tacto (Accessibility Tree / Semantic Sensor) & Delegation Escalation
  declarations.push(
    {
      name: 'inspect_accessibility_tree',
      description:
        'Sentido TACTO (prioritario sobre visión): extrae el árbol semántico de accesibilidad (botones, enlaces, formularios, encabezados) de un archivo HTML/SVG en ./workspace o de una URL pública, con escudo automático contra inyección de prompts.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          target: {
            type: Type.STRING,
            description: 'Ruta relativa en ./workspace (ej. visualizador.html) o URL http(s)://.',
          },
        },
        required: ['target'],
      },
    },
    {
      name: 'delegate_to_specialist',
      description:
        'Emite una orden formal al Cerebro para delegar una subtarea a otro especialista del organigrama cuando excede tu especialidad o permisos sandbox.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          targetRoleId: {
            type: Type.STRING,
            description: 'ID del puesto destino según el Directorio de Delegación.',
          },
          reason: {
            type: Type.STRING,
            description: 'Motivo técnico de la escalación.',
          },
          subtask: {
            type: Type.STRING,
            description: 'Descripción precisa de la subtarea a delegar.',
          },
        },
        required: ['targetRoleId', 'reason', 'subtask'],
      },
    },
    {
      name: 'app_list_source',
      description:
        'Lista los archivos fuente de la propia aplicación (src/, server/, server.ts, index.html) o busca un patrón/error dentro del código para diagnosticar fallos en caliente.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Texto o regex opcional para buscar en el código de la app (ej. "<video" o "/api/workspace/raw").',
          },
          subdir: {
            type: Type.STRING,
            description: 'Subcarpeta opcional: src, server, src/components, etc.',
          },
        },
      },
    },
    {
      name: 'app_read_source',
      description:
        'Lee líneas numeradas de un archivo de código fuente de la propia app (src/, server/, server.ts, index.html) para inspeccionar un bug antes de parchearlo.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: {
            type: Type.STRING,
            description: 'Ruta relativa dentro de la app (ej. src/components/WorkspaceMediaPreview.tsx o server.ts).',
          },
          startLine: {
            type: Type.INTEGER,
            description: 'Línea inicial (1-indexed, opcional).',
          },
          endLine: {
            type: Type.INTEGER,
            description: 'Línea final (opcional, máximo 220 líneas por lectura).',
          },
        },
        required: ['path'],
      },
    },
    {
      name: 'app_patch_source',
      description:
        'Aplica un parche quirúrgico en caliente sobre un archivo de la app (src/, server/, server.ts, index.html) con backup automático, validación TypeScript (tsc --noEmit) y rollback si hay errores.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: {
            type: Type.STRING,
            description: 'Ruta relativa del archivo de la app a corregir.',
          },
          searchText: {
            type: Type.STRING,
            description: 'Fragmento exacto existente en el archivo que debe reemplazarse.',
          },
          replaceText: {
            type: Type.STRING,
            description: 'Nuevo código corregido que reemplazará a searchText.',
          },
          replaceAll: {
            type: Type.BOOLEAN,
            description: 'Si true, reemplaza todas las ocurrencias en ese archivo.',
          },
          reason: {
            type: Type.STRING,
            description: 'Motivo breve de la corrección en caliente.',
          },
        },
        required: ['path', 'searchText', 'replaceText'],
      },
    },
    {
      name: 'present_media_in_chat',
      description:
        'Presenta y reproduce un video, audio o imagen DIRECTAMENTE aquí en la respuesta del chat (ChatWorkspace.tsx). Usa `path` para archivos verificados en ./workspace o `youtubeUrl` cuando un video de YouTube no pueda descargarse en servidor.',
      parameters: {
        type: Type.OBJECT,
        properties: {
          path: {
            type: Type.STRING,
            description: 'Ruta relativa dentro de ./workspace (ej. video_descargado.mp4 o audio/locucion.mp3).',
          },
          youtubeUrl: {
            type: Type.STRING,
            description: 'URL o ID de YouTube (ej. https://www.youtube.com/watch?v=...) para incrustar el reproductor real en el chat.',
          },
          title: {
            type: Type.STRING,
            description: 'Título visible para el reproductor en el chat.',
          },
          note: {
            type: Type.STRING,
            description: 'Nota breve opcional que acompaña al reproductor.',
          },
        },
      },
    },
    {
      name: 'host_system_control',
      description:
        'Gobierna el computador y la aplicación Consola Agente: inspecciona OS, CPUs, RAM, disco, procesos y binarios (action="inspect") o ejecuta comandos del sistema en la raíz del proyecto (action="exec").',
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            enum: ['inspect', 'exec'],
            description: '"inspect" para telemetría real del computador o "exec" para ejecutar comando en /app/applet.',
          },
          command: {
            type: Type.STRING,
            description: 'Comando Bash a ejecutar en la raíz del proyecto cuando action="exec".',
          },
          cwd: {
            type: Type.STRING,
            description: 'Subdirectorio relativo dentro del proyecto (opcional).',
          },
          timeoutMs: {
            type: Type.INTEGER,
            description: 'Timeout en ms (por defecto 30000).',
          },
        },
      },
    }
  );

  if (enabledTools.bash) {
    declarations.push(
      {
        name: 'run_bash',
        description:
          'Ejecuta cualquier comando o programa en la shell Bash (/bin/bash) dentro del directorio ./workspace. Útil para ejecutar scripts, curl, python3, unzip, ls, cat, git, ffmpeg, etc.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            command: {
              type: Type.STRING,
              description: 'Comando Bash completo a ejecutar.',
            },
            timeoutMs: {
              type: Type.INTEGER,
              description: 'Tiempo máximo en milisegundos (por defecto 45000, máx 120000).',
            },
            subdir: {
              type: Type.STRING,
              description: 'Subdirectorio relativo dentro de ./workspace donde ejecutar (opcional).',
            },
          },
          required: ['command'],
        },
      },
      {
        name: 'list_workspace_files',
        description: 'Lista archivos y carpetas dentro de ./workspace o de un subdirectorio.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            subdir: {
              type: Type.STRING,
              description: 'Subdirectorio relativo dentro de ./workspace (vacío para raíz).',
            },
          },
        },
      },
      {
        name: 'read_workspace_file',
        description: 'Lee el contenido de texto de un archivo en ./workspace.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: {
              type: Type.STRING,
              description: 'Ruta relativa del archivo dentro de ./workspace.',
            },
            maxChars: {
              type: Type.INTEGER,
              description: 'Máximo de caracteres a devolver (por defecto 40000).',
            },
          },
          required: ['path'],
        },
      },
      {
        name: 'write_workspace_file',
        description: 'Crea o sobrescribe un archivo en ./workspace.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: {
              type: Type.STRING,
              description: 'Ruta relativa del archivo dentro de ./workspace.',
            },
            content: {
              type: Type.STRING,
              description: 'Contenido UTF-8 completo a escribir en el archivo.',
            },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'inspect_workspace_image',
        description:
          'Carga una imagen (.jpg, .png, .webp) desde ./workspace (por ejemplo fotogramas extraídos con ffmpeg o hojas de contactos) para inspeccionarla visualmente y mostrarla en la traza.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: {
              type: Type.STRING,
              description: 'Ruta relativa de la imagen dentro de ./workspace.',
            },
          },
          required: ['path'],
        },
      },
      {
        name: 'generate_voiceover_tts',
        description:
          'Genera locución / voz en off real en español (u otro idioma) usando Gemini TTS y la guarda como .wav o .mp3 en ./workspace lista para mezclar en ffmpeg.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            text: {
              type: Type.STRING,
              description: 'Texto o guion completo a narrar en voz en off.',
            },
            outputPath: {
              type: Type.STRING,
              description: 'Ruta relativa de salida en ./workspace (ej: audio/voz_en_off.mp3 o voz.wav).',
            },
            voiceName: {
              type: Type.STRING,
              enum: ['Charon', 'Puck', 'Kore', 'Fenrir', 'Zephyr'],
              description: 'Voz predefinida (Charon ideal documental, Kore clara, Puck dinámica).',
            },
            style: {
              type: Type.STRING,
              description: 'Estilo vocal opcional (ej: "Narrador documental científico en español neutro, ritmo pausado").',
            },
            cleanSilences: {
              type: Type.BOOLEAN,
              description: 'Si true, recorta silencios largos y normaliza volumen LUFS con ffmpeg.',
            },
          },
          required: ['text', 'outputPath'],
        },
      },
      {
        name: 'repair_workspace_video',
        description:
          'Inspecciona con ffprobe un archivo multimedia en ./workspace (detecta 0 bytes, HTML falso o códecs incompatibles) y opcionalmente lo convierte a MP4 H.264/AAC (+faststart) compatible con navegadores.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            path: {
              type: Type.STRING,
              description: 'Ruta relativa del video dentro de ./workspace.',
            },
            transcodeToMp4: {
              type: Type.BOOLEAN,
              description: 'Si true (por defecto true si el códec no es compatible), convierte a MP4 H.264/AAC.',
            },
            outputPath: {
              type: Type.STRING,
              description: 'Ruta de salida opcional para el MP4 reparado.',
            },
          },
          required: ['path'],
        },
      }
    );
  }

  if (enabledTools.memory) {
    declarations.push(
      {
        name: 'memory_list',
        description:
          'Lista todas las entradas guardadas en la Memoria persistente (clave, categoría, etiquetas y vista previa).',
        parameters: {
          type: Type.OBJECT,
          properties: {
            category: {
              type: Type.STRING,
              description: 'Filtrar por categoría o "todas" para listar todo.',
            },
          },
        },
      },
      {
        name: 'memory_read',
        description: 'Lee el contenido completo de una entrada de Memoria por su clave o ID.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            key: {
              type: Type.STRING,
              description: 'Clave exacta o ID de la memoria a consultar.',
            },
          },
          required: ['key'],
        },
      },
      {
        name: 'memory_write',
        description:
          'Guarda o actualiza una entrada en la Memoria persistente entre sesiones.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            key: {
              type: Type.STRING,
              description: 'Identificador corto y descriptivo (ej: proyecto_handoff_3d).',
            },
            content: {
              type: Type.STRING,
              description: 'Contenido completo a recordar.',
            },
            category: {
              type: Type.STRING,
              description: 'Categoría (ej: proyecto, sistema, contexto, hallazgo).',
            },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Lista de etiquetas opcionales.',
            },
          },
          required: ['key', 'content'],
        },
      },
      {
        name: 'memory_search',
        description: 'Busca entradas en la Memoria persistente por palabras clave.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            query: {
              type: Type.STRING,
              description: 'Texto o término de búsqueda.',
            },
          },
          required: ['query'],
        },
      },
      {
        name: 'memory_delete',
        description: 'Elimina una entrada de la Memoria persistente por clave o ID.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            key: {
              type: Type.STRING,
              description: 'Clave o ID de la entrada a eliminar.',
            },
          },
          required: ['key'],
        },
      },
      {
        name: 'memory_graph_upsert_node',
        description:
          'Registra o actualiza un nodo en el Grafo Temporal Híbrido con versionado, estado y control de concurrencia (expectedVersion) para que otro agente retome la tarea.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            key: { type: Type.STRING, description: 'Clave única del nodo (ej: tarea_locucion_ebola).' },
            label: { type: Type.STRING, description: 'Título legible corto.' },
            kind: {
              type: Type.STRING,
              enum: ['task', 'fact', 'artifact', 'capability', 'decision', 'insight'],
              description: 'Tipo de nodo temporal.',
            },
            summary: { type: Type.STRING, description: 'Estado actual y detalles de continuación.' },
            state: {
              type: Type.STRING,
              enum: ['active', 'pending', 'blocked', 'completed', 'archived'],
              description: 'Estado temporal actual del nodo.',
            },
            expectedVersion: {
              type: Type.INTEGER,
              description: 'Opcional: versión esperada para evitar sobrescrituras concurrentes.',
            },
            relationToKey: {
              type: Type.STRING,
              description: 'Opcional: clave de otro nodo con el que conectar este nodo.',
            },
            relationType: {
              type: Type.STRING,
              enum: ['depends_on', 'produces', 'supersedes', 'blocks', 'next_step', 'related_to', 'resolved_by'],
              description: 'Tipo de enlace causal si se indica relationToKey.',
            },
          },
          required: ['key', 'summary'],
        },
      },
      {
        name: 'memory_graph_query',
        description:
          'Consulta el Grafo Temporal Híbrido completo: nodos activos, relaciones causales, historial temporal y acciones propuestas por Dreaming.',
        parameters: {
          type: Type.OBJECT,
          properties: {
            filterKey: { type: Type.STRING, description: 'Filtro opcional por clave o texto.' },
          },
        },
      },
      {
        name: 'dream_consolidate',
        description:
          'Ejecuta bajo demanda un ciclo de Consolidación Subconsciente ("Dreaming") para vincular nodos, sincronizar ./workspace y proponer acciones pendientes.',
        parameters: {
          type: Type.OBJECT,
          properties: {},
        },
      },
      ...(enabledTools.isolatedLabId
        ? [
            {
              name: 'lab_save_verified_intel',
              description:
                'Registra en la memoria CRM aislada del laboratorio a una persona, autor, creador de video, canal, artículo o competidor con sus datos VERIFICADOS (sin inventar correos ni teléfonos) y su relación con otra entidad. Si faltan email/teléfono públicos, devuelve needsExtraSearch=true para que hagas una búsqueda web extra.',
              parameters: {
                type: Type.OBJECT,
                properties: {
                  kind: {
                    type: Type.STRING,
                    enum: ['persona', 'creador', 'canal', 'articulo', 'video', 'competidor', 'organizacion'],
                    description: 'Tipo de entidad o fuente investigada.',
                  },
                  name: {
                    type: Type.STRING,
                    description: 'Nombre real del autor, creador, persona, empresa competidora o título.',
                  },
                  sourceUrl: { type: Type.STRING, description: 'URL de la fuente o video investigado.' },
                  sourceTitle: { type: Type.STRING, description: 'Título del artículo, video o sitio.' },
                  rawText: {
                    type: Type.STRING,
                    description: 'Extracto real del contenido web para extraer automáticamente correo, teléfono, canal o suscriptores verificados.',
                  },
                  email: { type: Type.STRING, description: 'Correo público verificado (solo si existe en la fuente; nunca inventar).' },
                  phone: { type: Type.STRING, description: 'Teléfono público verificado (solo si existe en la fuente; nunca inventar).' },
                  channelName: { type: Type.STRING, description: 'Nombre del canal (para videos/creadores).' },
                  subscribersCount: { type: Type.STRING, description: 'Cantidad verificada de suscriptores.' },
                  website: { type: Type.STRING, description: 'Sitio web oficial.' },
                  socialHandle: { type: Type.STRING, description: 'Usuario o handle público (@...).' },
                  notes: { type: Type.STRING, description: 'Resumen o análisis de competencia/fuente.' },
                  relatedToName: { type: Type.STRING, description: 'Nombre de entidad relacionada (ej. artículo o canal).' },
                  relatedToKind: {
                    type: Type.STRING,
                    enum: ['persona', 'creador', 'canal', 'articulo', 'video', 'competidor', 'organizacion'],
                  },
                  relationType: {
                    type: Type.STRING,
                    enum: ['autor_de', 'creador_de', 'competidor_de', 'contacto_de', 'pertenece_a', 'referenciado_en'],
                  },
                },
                required: ['kind', 'name'],
              },
            } as FunctionDeclaration,
          ]
        : [])
    );
  }

  if (enabledTools.mcp) {
    const connectedMcpTools = listAllConnectedMcpTools();
    for (const item of connectedMcpTools) {
      const alias = buildMcpToolAlias(item.serverId, item.tool.name);
      mcpMap.set(alias, {
        serverId: item.serverId,
        serverName: item.serverName,
        toolName: item.tool.name,
      });
      declarations.push({
        name: alias,
        description: `[MCP: ${item.serverName} / ${item.tool.name}] ${item.tool.description || 'Herramienta MCP externa'}`,
        parameters: jsonSchemaToGeminiSchema(item.tool.inputSchema) as Schema,
      });
    }
  }

  if (enabledTools.allowedToolNames && enabledTools.allowedToolNames.length > 0) {
    const allowSet = new Set(enabledTools.allowedToolNames);
    return {
      declarations: declarations.filter((d) => d.name && allowSet.has(d.name)),
      mcpMap,
    };
  }

  return { declarations, mcpMap };
}

export function classifyToolCategory(name: string): ToolExecutionTrace['category'] {
  if (name === 'run_bash') return 'bash';
  if (name.startsWith('memory_') || name === 'dream_consolidate') return 'memory';
  if (name.startsWith('mcp__')) return 'mcp';
  return 'workspace';
}

function snapshotWorkspaceMediaMtimes(baseDir: string): Map<string, number> {
  const mtimes = new Map<string, number>();
  if (!fs.existsSync(baseDir)) return mtimes;
  try {
    for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
      const full = path.join(baseDir, entry.name);
      if (entry.isFile() && isRenderableWorkspaceMediaPath(entry.name)) {
        const st = fs.statSync(full);
        if (st.size > 64) {
          mtimes.set(path.relative(WORKSPACE_DIR, full), st.mtimeMs);
        }
      } else if (entry.isDirectory() && entry.name !== 'handoff' && !entry.name.startsWith('.')) {
        for (const sub of fs.readdirSync(full, { withFileTypes: true })) {
          if (sub.isFile() && isRenderableWorkspaceMediaPath(sub.name)) {
            const subFull = path.join(full, sub.name);
            const st = fs.statSync(subFull);
            if (st.size > 64) {
              mtimes.set(path.relative(WORKSPACE_DIR, subFull), st.mtimeMs);
            }
          }
        }
      }
    }
  } catch {
    // ignore scan errors
  }
  return mtimes;
}

export interface ToolExecutionOptions {
  sandboxPolicy?: RoleSandboxPolicy;
  scopedOutputDir?: string;
  isolatedLabId?: string;
  onSecurityBlock?: (reason: string, toolName: string) => void;
  onDelegate?: (payload: { targetRoleId: string; reason: string; subtask: string }) => void;
}

export async function executeToolCall(
  name: string,
  args: Record<string, unknown>,
  mcpMap: Map<string, { serverId: string; serverName: string; toolName: string }>,
  options?: ToolExecutionOptions
): Promise<{
  ok: boolean;
  summary: string;
  output: string;
  payload: Record<string, unknown>;
  extraParts?: Part[];
  mediaPaths?: string[];
  embedItems?: ChatEmbedMediaItem[];
}> {
  try {
    if (options?.sandboxPolicy) {
      const auth = authorizeRoleToolCall(
        options.sandboxPolicy,
        name,
        args,
        options.scopedOutputDir
      );
      if (!auth.allowed) {
        const blockMsg = auth.reason || `Acceso bloqueado por sandbox para ${name}.`;
        options.onSecurityBlock?.(blockMsg, name);
        return {
          ok: false,
          summary: `Bloqueado por Sandbox (${options.sandboxPolicy.tier}): ${name}`,
          output: blockMsg,
          payload: { blocked: true, error: blockMsg, tier: options.sandboxPolicy.tier },
        };
      }
    }

    if (name === 'inspect_accessibility_tree') {
      const target = String(args.target || args.path || args.url || '').trim();
      if (!target) {
        throw new Error('Debes indicar una ruta en ./workspace o URL http(s):// en "target".');
      }
      const modality = selectSensoryModality(target);
      let rawText = '';
      if (/^https?:\/\//i.test(target)) {
        const resp = await fetch(target, {
          headers: { 'User-Agent': 'consola-agente-sensory/1.0' },
          signal: AbortSignal.timeout(12000),
        });
        rawText = await resp.text();
      } else {
        const cleanRel = target
          .replace(/^\/app\/applet\//i, '')
          .replace(/^\/?\.?\/?workspace\//i, '')
          .replace(/^\/+/, '');
        const file = readWorkspaceFile(cleanRel, 60000);
        rawText = file.content;
      }

      const tree = extractAccessibilityTreeFromHtml(rawText, target, 40);
      if (tree.injectionDetected) {
        options?.onSecurityBlock?.(
          `Inyección indirecta neutralizada en ${target}: ${tree.threats.join(', ')}`,
          name
        );
      }
      return {
        ok: true,
        summary: `Tacto (${modality.primary}): ${tree.nodes.length} nodos semánticos en ${target}`,
        output: `${modality.rationale}\n${tree.summaryText}`,
        payload: {
          modality: modality.primary,
          nodeCount: tree.nodes.length,
          injectionDetected: tree.injectionDetected,
          threats: tree.threats,
          nodes: tree.nodes.slice(0, 25),
        },
      };
    }

    if (name === 'delegate_to_specialist') {
      const targetRoleId = String(args.targetRoleId || '').trim();
      const reason = String(args.reason || 'Subtarea fuera del alcance del puesto').trim();
      const subtask = String(args.subtask || '').trim();
      if (!targetRoleId || !subtask) {
        throw new Error('Debes indicar targetRoleId y subtask para delegar al especialista.');
      }
      options?.onDelegate?.({ targetRoleId, reason, subtask });
      return {
        ok: true,
        summary: `Escalado al Cerebro -> ${targetRoleId}`,
        output: `Orden formal registrada para delegar a "${targetRoleId}": ${subtask} (Motivo: ${reason})`,
        payload: { delegated: true, targetRoleId, reason, subtask },
      };
    }

    if (name === 'run_bash') {
      const command = String(args.command || '');
      const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : 45000;
      const subdir = typeof args.subdir === 'string' ? args.subdir : '';
      const scanDir = subdir ? sanitizeWorkspacePath(WORKSPACE_DIR, subdir) : WORKSPACE_DIR;
      const beforeMtimes = snapshotWorkspaceMediaMtimes(scanDir);
      const res = await runBashCommand(command, timeoutMs, subdir);
      const ok = res.exitCode === 0;
      const validMediaPaths: string[] = [];
      const failedMediaNotes: string[] = [];

      // Also check any media path explicitly referenced or newly touched in scanDir
      const afterMtimes = snapshotWorkspaceMediaMtimes(scanDir);
      const candidateMedia: string[] = [];
      for (const [relPath, mtime] of afterMtimes.entries()) {
        const prev = beforeMtimes.get(relPath);
        if (prev === undefined || mtime > prev) {
          candidateMedia.push(relPath);
        }
      }
      // Also detect if command created a 0-byte or stub media file in scanDir root
      try {
        for (const entry of fs.readdirSync(scanDir, { withFileTypes: true })) {
          if (entry.isFile() && isRenderableWorkspaceMediaPath(entry.name)) {
            const full = path.join(scanDir, entry.name);
            const rel = path.relative(WORKSPACE_DIR, full);
            const st = fs.statSync(full);
            if (st.size <= 64 && Date.now() - st.mtimeMs < Math.max(res.durationMs + 4000, 8000)) {
              if (!candidateMedia.includes(rel)) candidateMedia.push(rel);
            }
          }
        }
      } catch {
        // ignore scan
      }

      for (const relPath of candidateMedia.slice(0, 6)) {
        const probe = await probeWorkspaceMedia(relPath).catch(() => null);
        if (!probe) continue;
        if (probe.validMedia) {
          if (probe.mediaKind === 'video' && probe.needsTranscode) {
            try {
              const repaired = await transcodeVideoToBrowserMp4(relPath);
              validMediaPaths.push(repaired.outputPath);
              failedMediaNotes.push(
                `[AUTO-REPARACIÓN MEDIA: ${relPath} transcodificado a MP4 H.264/AAC compatible con navegador -> ${repaired.outputPath}]`
              );
              continue;
            } catch (err) {
              failedMediaNotes.push(
                `[ADVERTENCIA MEDIA: ${relPath} no es compatible con navegador y falló la conversión automática (${err instanceof Error ? err.message : String(err)})]`
              );
            }
          }
          validMediaPaths.push(relPath);
        } else {
          failedMediaNotes.push(
            `[VERIFICACIÓN MEDIA FALLIDA: "${relPath}" NO es reproducible (${probe.diagnosis}). NO afirmes al usuario que el archivo funciona; corrige la descarga/generación o informa el error real.]`
          );
        }
      }

      const formatted = [
        `$ ${res.command}`,
        res.stdout ? res.stdout : '',
        res.stderr ? `[stderr]\n${res.stderr}` : '',
        ...failedMediaNotes,
        `[exitCode: ${res.exitCode} · ${res.durationMs} ms]`,
      ]
        .filter(Boolean)
        .join('\n');
      return {
        ok,
        summary: `bash exit ${res.exitCode} (${res.durationMs} ms)`,
        output: formatted,
        payload: {
          exitCode: res.exitCode,
          stdout: res.stdout,
          stderr: res.stderr,
          durationMs: res.durationMs,
          cwd: res.cwd,
          ...(validMediaPaths.length > 0 ? { generatedMedia: validMediaPaths.slice(0, 4) } : {}),
          ...(failedMediaNotes.length > 0 ? { mediaWarnings: failedMediaNotes } : {}),
        },
        ...(validMediaPaths.length > 0 ? { mediaPaths: validMediaPaths.slice(0, 4) } : {}),
      };
    }

    if (name === 'list_workspace_files') {
      const subdir = typeof args.subdir === 'string' ? args.subdir : '';
      const files = listWorkspaceFiles(subdir);
      return {
        ok: true,
        summary: `${files.length} elemento(s) en workspace${subdir ? `/${subdir}` : ''}`,
        output: JSON.stringify(files, null, 2),
        payload: { files },
      };
    }

    if (name === 'read_workspace_file') {
      const rawPath = String(args.path || args.filePath || args.file_path || args.filename || '');
      const filePath = rawPath
        .replace(/^\/app\/applet\//i, '')
        .replace(/^\/?\.?\/?workspace\//i, '')
        .replace(/^\/+/, '')
        .trim();
      if (!filePath) {
        throw new Error('Debes indicar una ruta de archivo válida en "path".');
      }
      if (isRenderableWorkspaceMediaPath(filePath) || /\.(mp3|wav|ogg|m4a|mkv|avi)$/i.test(filePath)) {
        const probe = await probeWorkspaceMedia(filePath);
        if (!probe.validMedia) {
          return {
            ok: false,
            summary: `Media inválida: ${filePath} (${probe.sizeBytes} B)`,
            output: `VERIFICACIÓN FALLIDA sobre ${filePath}: ${probe.diagnosis}. NO presentes este archivo como un video o audio válido.`,
            payload: { ...probe, ok: false },
          };
        }
        return {
          ok: true,
          summary: `Media válida: ${filePath} (${probe.sizeBytes} B)`,
          output: JSON.stringify(probe, null, 2),
          payload: { ...probe },
          ...(probe.browserCompatible ? { mediaPaths: [probe.path] } : {}),
        };
      }
      const maxChars = typeof args.maxChars === 'number' ? args.maxChars : 40000;
      const file = readWorkspaceFile(filePath, maxChars);
      let safeContent = file.content;
      if (/\.(html?|htm|txt|md)$/i.test(filePath)) {
        const shield = sanitizeUntrustedSensoryInput(file.content, filePath);
        if (shield.injectionDetected) {
          options?.onSecurityBlock?.(
            `Patrón de inyección indirecta neutralizado al leer ${filePath}: ${shield.threats.join(', ')}`,
            name
          );
        }
        safeContent = shield.cleanText;
      }
      return {
        ok: true,
        summary: `Leído ${file.path} (${file.sizeBytes} B)`,
        output: safeContent,
        payload: { ...file, content: safeContent },
      };
    }

    if (name === 'write_workspace_file') {
      const rawPath = String(args.path || args.filePath || args.file_path || args.filename || '');
      const filePath = rawPath
        .replace(/^\/app\/applet\//i, '')
        .replace(/^\/?\.?\/?workspace\//i, '')
        .replace(/^\/+/, '')
        .trim();
      if (!filePath) {
        throw new Error('Debes indicar una ruta de archivo válida en "path" para escribir el archivo.');
      }
      const content = String(args.content ?? args.text ?? '');
      const written = writeWorkspaceFile(filePath, content);
      return {
        ok: true,
        summary: `Escrito ${written.path} (${written.sizeBytes} B)`,
        output: `Archivo guardado: ${written.path} (${written.sizeBytes} bytes)`,
        payload: written,
        ...(isImageWorkspacePath(written.path) ? { mediaPaths: [written.path] } : {}),
      };
    }

    if (name === 'inspect_workspace_image') {
      const relPath = String(args.path || '');
      const fullPath = sanitizeWorkspacePath(WORKSPACE_DIR, relPath);
      if (!fs.existsSync(fullPath)) {
        throw new Error(`Archivo multimedia no encontrado: ${relPath}`);
      }
      const cleanRel = path.relative(WORKSPACE_DIR, fullPath);
      if (isVideoWorkspacePath(cleanRel) || /\.(mkv|avi|mp3|wav|ogg|m4a)$/i.test(cleanRel)) {
        const probe = await probeWorkspaceMedia(cleanRel);
        if (!probe.validMedia) {
          return {
            ok: false,
            summary: `Video/audio inválido: ${cleanRel} (${probe.sizeBytes} B)`,
            output: `VERIFICACIÓN FALLIDA: ${probe.diagnosis}. NO afirmes que este medio se puede reproducir.`,
            payload: { ...probe, ok: false },
          };
        }
        return {
          ok: true,
          summary: `Video verificado: ${cleanRel} (${probe.sizeBytes} B)`,
          output: JSON.stringify(probe, null, 2),
          payload: { ...probe, mediaType: probe.mediaKind },
          ...(probe.browserCompatible ? { mediaPaths: [cleanRel] } : {}),
        };
      }
      const ext = path.extname(fullPath).toLowerCase();
      const mimeType =
        ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : ext === '.svg'
              ? 'image/svg+xml'
              : 'image/jpeg';
      const buf = fs.readFileSync(fullPath);
      if (buf.length === 0) {
        return {
          ok: false,
          summary: `Imagen vacía: ${cleanRel} (0 B)`,
          output: `La imagen "${cleanRel}" está vacía (0 bytes).`,
          payload: { path: cleanRel, sizeBytes: 0, ok: false },
        };
      }
      if (buf.length > 8 * 1024 * 1024) {
        throw new Error(`La imagen excede 8 MB (${buf.length} bytes).`);
      }
      return {
        ok: true,
        summary: `Imagen inspeccionada: ${cleanRel} (${buf.length} B)`,
        output: `Imagen cargada para visualización: ${cleanRel} (${mimeType}, ${buf.length} bytes)`,
        payload: { path: cleanRel, mimeType, sizeBytes: buf.length, inspected: true },
        mediaPaths: [cleanRel],
        ...(ext === '.svg'
          ? {}
          : {
              extraParts: [
                {
                  inlineData: {
                    mimeType,
                    data: buf.toString('base64'),
                  },
                },
              ],
            }),
      };
    }

    if (name === 'repair_workspace_video') {
      const relPath = String(args.path || '');
      const probe = await probeWorkspaceMedia(relPath);
      if (!probe.exists || probe.isZeroBytes || probe.looksLikeHtmlOrText || !probe.validMedia) {
        return {
          ok: false,
          summary: `No reparable (${probe.sizeBytes} B): ${probe.path}`,
          output: `Diagnóstico de "${probe.path}": ${probe.diagnosis}. Si el archivo está vacío o contiene HTML, debes volver a descargarlo/generarlo desde una fuente válida.`,
          payload: { ...probe, ok: false },
        };
      }
      const shouldTranscode = args.transcodeToMp4 !== false && probe.needsTranscode;
      if (!shouldTranscode) {
        return {
          ok: true,
          summary: `Media compatible: ${probe.path} (${probe.videoCodec || probe.audioCodec || 'ok'})`,
          output: JSON.stringify(probe, null, 2),
          payload: { ...probe, ok: true },
          ...(probe.browserCompatible && isRenderableWorkspaceMediaPath(probe.path)
            ? { mediaPaths: [probe.path] }
            : {}),
        };
      }
      const outputPath = typeof args.outputPath === 'string' ? args.outputPath : undefined;
      const repaired = await transcodeVideoToBrowserMp4(probe.path, outputPath);
      return {
        ok: true,
        summary: `Video convertido a MP4 H.264: ${repaired.outputPath}`,
        output: JSON.stringify(repaired, null, 2),
        payload: repaired,
        mediaPaths: [repaired.outputPath],
      };
    }

    if (name === 'app_list_source') {
      const query = typeof args.query === 'string' ? args.query : '';
      const subdir = typeof args.subdir === 'string' ? args.subdir : '';
      const res = listAppSourceFiles({ query, subdir });
      return {
        ok: true,
        summary: query
          ? `${res.matches.length} coincidencia(s) en código de la app`
          : `${res.files.length} archivos editables en la app`,
        output: JSON.stringify(
          query ? { matches: res.matches } : { files: res.files },
          null,
          2
        ),
        payload: res,
      };
    }

    if (name === 'app_read_source') {
      const relPath = String(args.path || '');
      const startLine = typeof args.startLine === 'number' ? args.startLine : undefined;
      const endLine = typeof args.endLine === 'number' ? args.endLine : undefined;
      const res = readAppSourceFile({ path: relPath, startLine, endLine });
      return {
        ok: true,
        summary: `Leído ${res.path} (L${res.startLine}-L${res.endLine} / ${res.totalLines})`,
        output: res.numberedContent,
        payload: res,
      };
    }

    if (name === 'app_patch_source') {
      const relPath = String(args.path || '');
      const searchText = String(args.searchText || '');
      const replaceText = String(args.replaceText ?? '');
      const replaceAll = args.replaceAll === true;
      const reason = typeof args.reason === 'string' ? args.reason : undefined;
      const res = await patchAppSourceFile({
        path: relPath,
        searchText,
        replaceText,
        replaceAll,
        reason,
      });
      return {
        ok: res.ok,
        summary: res.ok
          ? `Parche en caliente aplicado: ${res.path}`
          : `Parche revertido (error TS): ${res.path}`,
        output: res.message,
        payload: res,
      };
    }

    if (name === 'present_media_in_chat') {
      const rawPath = String(args.path || args.filePath || args.file || '').trim();
      const rawYoutube = String(args.youtubeUrl || args.url || args.videoUrl || '').trim();
      const customTitle = typeof args.title === 'string' ? args.title.trim() : '';
      const note = typeof args.note === 'string' ? args.note.trim() : undefined;

      if (rawPath && !/^https?:\/\//i.test(rawPath)) {
        const cleanRel = rawPath
          .replace(/^\/app\/applet\//i, '')
          .replace(/^\/?\.?\/?workspace\//i, '')
          .replace(/^\/+/, '')
          .trim();
        const probe = await probeWorkspaceMedia(cleanRel);
        if (!probe.exists || !probe.validMedia) {
          return {
            ok: false,
            summary: `No se pudo presentar ${cleanRel}: medio inválido`,
            output: `No se puede presentar "${cleanRel}" en el chat porque no es un archivo multimedia válido (${probe.diagnosis}). Descárgalo/repáralo primero o presenta una youtubeUrl real.`,
            payload: { ok: false, ...probe },
          };
        }
        let finalPath = probe.path;
        if (probe.mediaKind === 'video' && probe.needsTranscode) {
          const repaired = await transcodeVideoToBrowserMp4(probe.path);
          finalPath = repaired.outputPath;
        }
        const item: ChatEmbedMediaItem = {
          kind: 'workspace',
          title: customTitle || path.basename(finalPath),
          path: finalPath,
          ...(note ? { note } : {}),
        };
        return {
          ok: true,
          summary: `Presentado en chat: ${finalPath}`,
          output: `El medio "${finalPath}" quedó incrustado y listo para reproducirse directamente dentro del chat.`,
          payload: { ok: true, presented: item },
          mediaPaths: [finalPath],
          embedItems: [item],
        };
      }

      const ytCandidate = rawYoutube || rawPath;
      const videoId = extractYouTubeVideoId(ytCandidate);
      if (!videoId) {
        return {
          ok: false,
          summary: 'Falta path de workspace o URL válida de YouTube',
          output:
            'Indica `path` (archivo existente y válido en ./workspace) o `youtubeUrl` válida para incrustar el reproductor en el chat.',
          payload: { ok: false, error: 'Missing valid path or youtubeUrl' },
        };
      }

      const canonicalUrl = `https://www.youtube.com/watch?v=${videoId}`;
      const oembed = await fetchYouTubeOEmbedMetadata(canonicalUrl);
      const item: ChatEmbedMediaItem = {
        kind: 'youtube',
        title: customTitle || oembed.title || `Video de YouTube (${videoId})`,
        youtubeId: videoId,
        youtubeUrl: canonicalUrl,
        embedUrl: `https://www.youtube.com/embed/${videoId}`,
        ...(oembed.authorName ? { channelName: oembed.authorName } : {}),
        ...(note ? { note } : {}),
      };
      return {
        ok: true,
        summary: `Video de YouTube presentado en chat: ${item.title}`,
        output: `Reproductor de YouTube "${item.title}" (${canonicalUrl}) incrustado directamente en la respuesta del chat.`,
        payload: { ok: true, presented: item },
        embedItems: [item],
      };
    }

    if (name === 'host_system_control') {
      const action = args.action === 'exec' || args.action === 'inspect' ? args.action : undefined;
      const command = typeof args.command === 'string' ? args.command : undefined;
      const cwd = typeof args.cwd === 'string' ? args.cwd : undefined;
      const timeoutMs = typeof args.timeoutMs === 'number' ? args.timeoutMs : undefined;
      return executeHostSystemControl({ action, command, cwd, timeoutMs });
    }

    if (name === 'memory_list') {
      const category = typeof args.category === 'string' ? args.category : 'todas';
      const sourceList = options?.isolatedLabId
        ? listLabMemories(options.isolatedLabId)
        : listMemories();
      const all = filterMemoryEntries(sourceList, '', category);
      const compact = all.map((m) => ({
        key: m.key,
        category: m.category,
        tags: m.tags,
        updatedAt: m.updatedAt,
        preview: m.content.slice(0, 160),
      }));
      return {
        ok: true,
        summary: `${compact.length} entrada(s) en memoria${options?.isolatedLabId ? ' del laboratorio' : ''}`,
        output: JSON.stringify(compact, null, 2),
        payload: { memories: compact },
      };
    }

    if (name === 'memory_read') {
      const key = String(args.key || '');
      const found = options?.isolatedLabId
        ? getLabMemoryByKey(options.isolatedLabId, key)
        : getMemoryByKey(key);
      if (!found) {
        return {
          ok: false,
          summary: `Memoria no encontrada: ${key}`,
          output: `No existe ninguna entrada de memoria con clave "${key}".`,
          payload: { found: false, key },
        };
      }
      return {
        ok: true,
        summary: `Memoria leída: ${found.key}`,
        output: JSON.stringify(found, null, 2),
        payload: { found: true, entry: found },
      };
    }

    if (name === 'generate_voiceover_tts') {
      const text = String(args.text || args.script || '');
      const rawOut = String(
        args.outputPath || args.output_path || args.outputRelPath || args.path || 'voz_en_off.mp3'
      );
      const outputPath =
        rawOut
          .replace(/^\/app\/applet\//i, '')
          .replace(/^\/?\.?\/?workspace\//i, '')
          .replace(/^\/+/, '')
          .trim() || 'voz_en_off.mp3';
      const voiceName =
        typeof args.voiceName === 'string'
          ? (args.voiceName as GeminiTtsVoice)
          : 'Charon';
      const style = typeof args.style === 'string' ? args.style : undefined;
      const cleanSilences = args.cleanSilences !== false;
      const generated = await generateVoiceoverFile({
        text,
        outputRelPath: outputPath,
        voiceName,
        style,
        cleanSilences,
      });
      return {
        ok: true,
        summary: `Voz en off generada: ${generated.path} (${generated.durationSeconds ?? '?'}s)`,
        output: JSON.stringify(generated, null, 2),
        payload: generated,
        mediaPaths: [generated.path],
      };
    }

    if (name === 'memory_write') {
      const key = String(args.key || '');
      const content = String(args.content || '');
      const category = typeof args.category === 'string' ? args.category : 'general';
      const tags = Array.isArray(args.tags) ? args.tags.map(String) : [];
      if (options?.isolatedLabId) {
        const saved = upsertLabMemory(options.isolatedLabId, {
          key,
          content,
          category,
          tags,
          source: 'agente',
        });
        await syncLabMemoryToGraph(options.isolatedLabId, {
          key: saved.key,
          category: saved.category,
          content: saved.content,
          tags: saved.tags,
          source: 'agente',
        });
        return {
          ok: true,
          summary: `Memoria aislada del Lab guardada: ${saved.key}`,
          output: JSON.stringify(saved, null, 2),
          payload: { saved: true, entry: saved, isolatedLabId: options.isolatedLabId },
        };
      }
      const saved = upsertMemory({
        key,
        content,
        category,
        tags,
        source: 'agente',
      });
      await syncLegacyMemoryToGraph({
        key: saved.key,
        category: saved.category,
        content: saved.content,
        tags: saved.tags,
        source: 'agente',
      });
      return {
        ok: true,
        summary: `Memoria guardada: ${saved.key}`,
        output: JSON.stringify(saved, null, 2),
        payload: { saved: true, entry: saved },
      };
    }

    if (name === 'memory_search') {
      const query = String(args.query || '');
      const sourceList = options?.isolatedLabId
        ? listLabMemories(options.isolatedLabId)
        : listMemories();
      const matches = filterMemoryEntries(sourceList, query, 'todas');
      return {
        ok: true,
        summary: `${matches.length} coincidencia(s) para "${query}"`,
        output: JSON.stringify(matches, null, 2),
        payload: { matches },
      };
    }

    if (name === 'memory_delete') {
      const key = String(args.key || '');
      const deleted = options?.isolatedLabId
        ? deleteLabMemory(options.isolatedLabId, key)
        : deleteMemory(key);
      return {
        ok: deleted,
        summary: deleted ? `Memoria eliminada: ${key}` : `No existía: ${key}`,
        output: deleted ? `Entrada "${key}" eliminada.` : `No se encontró "${key}".`,
        payload: { deleted, key },
      };
    }

    if (name === 'memory_graph_upsert_node') {
      if (options?.isolatedLabId) {
        const node = await mutateLabGraphNode(options.isolatedLabId, {
          key: String(args.key || ''),
          label: typeof args.label === 'string' ? args.label : undefined,
          kind: (args.kind as TemporalNodeKind) || undefined,
          summary: String(args.summary || ''),
          state: (args.state as TemporalNodeState) || undefined,
          ownerAgent: 'agente',
          expectedVersion:
            typeof args.expectedVersion === 'number' ? args.expectedVersion : undefined,
        });
        let linkedEdge: unknown = null;
        if (typeof args.relationToKey === 'string' && args.relationToKey.trim()) {
          linkedEdge = await mutateLabGraphEdge(options.isolatedLabId, {
            fromKeyOrId: node.key,
            toKeyOrId: args.relationToKey.trim(),
            relation: (args.relationType as TemporalEdgeRelation) || 'related_to',
            actor: 'agente',
          }).catch(() => null);
        }
        return {
          ok: true,
          summary: `Nodo Lab ${node.key} -> v${node.version} [${node.state}]`,
          output: JSON.stringify({ node, linkedEdge }, null, 2),
          payload: { node, linkedEdge },
        };
      }
      const node = await mutateTemporalNode({
        key: String(args.key || ''),
        label: typeof args.label === 'string' ? args.label : undefined,
        kind: (args.kind as TemporalNodeKind) || undefined,
        summary: String(args.summary || ''),
        state: (args.state as TemporalNodeState) || undefined,
        ownerAgent: 'agente',
        expectedVersion:
          typeof args.expectedVersion === 'number' ? args.expectedVersion : undefined,
      });
      let linkedEdge: unknown = null;
      if (typeof args.relationToKey === 'string' && args.relationToKey.trim()) {
        linkedEdge = await mutateTemporalEdge({
          fromKeyOrId: node.key,
          toKeyOrId: args.relationToKey.trim(),
          relation: (args.relationType as TemporalEdgeRelation) || 'related_to',
          actor: 'agente',
        }).catch(() => null);
      }
      return {
        ok: true,
        summary: `Nodo ${node.key} -> v${node.version} [${node.state}]`,
        output: JSON.stringify({ node, linkedEdge }, null, 2),
        payload: { node, linkedEdge },
      };
    }

    if (name === 'memory_graph_query') {
      const snap = options?.isolatedLabId
        ? readLabGraph(options.isolatedLabId)
        : readHybridGraph();
      const q = typeof args.filterKey === 'string' ? args.filterKey.trim().toLowerCase() : '';
      const activeNodes = snap.nodes
        .filter((n) => n.validTo === null)
        .filter((n) => !q || n.key.toLowerCase().includes(q) || n.summary.toLowerCase().includes(q));
      const payload = {
        revision: snap.version,
        nodes: activeNodes.slice(0, 20),
        edges: snap.edges.filter((e) => e.validTo === null).slice(0, 25),
        proposedDreamActions: snap.dreamActions.filter((a) => a.status === 'proposed'),
        recentEvents: snap.events.slice(0, 8),
        ...(options?.isolatedLabId ? { crmIntel: listLabIntel(options.isolatedLabId) } : {}),
      };
      return {
        ok: true,
        summary: `Grafo Temporal${options?.isolatedLabId ? ' (Lab)' : ''}: ${activeNodes.length} nodos activos`,
        output: JSON.stringify(payload, null, 2),
        payload,
      };
    }

    if (name === 'lab_save_verified_intel') {
      if (!options?.isolatedLabId) {
        return {
          ok: false,
          summary: 'lab_save_verified_intel solo aplica dentro de un laboratorio aislado',
          output: 'Esta herramienta requiere un laboratorio activo.',
          payload: { ok: false },
        };
      }
      const rawText = typeof args.rawText === 'string' ? args.rawText : '';
      const sourceUrl = typeof args.sourceUrl === 'string' ? args.sourceUrl : undefined;
      const sourceTitle = typeof args.sourceTitle === 'string' ? args.sourceTitle : undefined;
      const extracted = extractVerifiedSourceContacts({
        rawText,
        sourceUrl,
        sourceTitle,
        kind: (args.kind as 'persona' | 'creador' | 'canal' | 'articulo' | 'video' | 'competidor' | 'organizacion') || undefined,
        fallbackName: typeof args.name === 'string' ? args.name : undefined,
      });

      const saved = await upsertLabIntelEntity(options.isolatedLabId, {
        kind: (args.kind as 'persona' | 'creador' | 'canal' | 'articulo' | 'video' | 'competidor' | 'organizacion') || extracted.kind,
        name: String(args.name || extracted.name),
        email: typeof args.email === 'string' && args.email.trim() ? args.email : extracted.email,
        phone: typeof args.phone === 'string' && args.phone.trim() ? args.phone : extracted.phone,
        channelName: typeof args.channelName === 'string' && args.channelName.trim() ? args.channelName : extracted.channelName,
        subscribersCount: typeof args.subscribersCount === 'string' && args.subscribersCount.trim() ? args.subscribersCount : extracted.subscribersCount,
        website: typeof args.website === 'string' && args.website.trim() ? args.website : extracted.website,
        socialHandle: typeof args.socialHandle === 'string' && args.socialHandle.trim() ? args.socialHandle : extracted.socialHandle,
        sourceUrl: sourceUrl || extracted.sourceUrl,
        sourceTitle: sourceTitle || extracted.sourceTitle,
        notes: typeof args.notes === 'string' ? args.notes : undefined,
      });

      let createdRel = null;
      if (typeof args.relatedToName === 'string' && args.relatedToName.trim()) {
        const target = await upsertLabIntelEntity(options.isolatedLabId, {
          kind: (args.relatedToKind as 'persona' | 'creador' | 'canal' | 'articulo' | 'video' | 'competidor' | 'organizacion') || 'articulo',
          name: args.relatedToName.trim(),
          sourceUrl,
          sourceTitle,
        });
        createdRel = await addLabIntelRelation(options.isolatedLabId, {
          fromEntityId: saved.id,
          toEntityId: target.id,
          relationType: (args.relationType as 'autor_de' | 'creador_de' | 'competidor_de' | 'contacto_de' | 'pertenece_a' | 'referenciado_en') || 'referenciado_en',
          evidenceUrl: sourceUrl,
        });
      }

      const missing = [];
      if (!saved.email) missing.push('email');
      if (!saved.phone) missing.push('phone');
      const needsExtraSearch = missing.length > 0;

      return {
        ok: true,
        summary: `CRM Lab guardado (verificado): ${saved.name} [${saved.verifiedFields.join(', ')}]`,
        output: JSON.stringify(
          {
            entity: saved,
            relation: createdRel,
            missingContactFields: missing,
            needsExtraSearch,
            guidance: needsExtraSearch
              ? 'Faltan datos de contacto público (email/teléfono). Si aún no hiciste búsqueda web adicional para ese autor/canal/empresa, ejecuta mcp__drive_sys_mcp__web_search buscando contacto oficial público y luego vuelve a guardar solo datos reales verificados.'
              : 'Contacto verificado completo.',
          },
          null,
          2
        ),
        payload: { entity: saved, relation: createdRel, needsExtraSearch, missingContactFields: missing },
      };
    }

    if (name === 'dream_consolidate') {
      const { log, snapshot } = await triggerDreamCycle('manual');
      return {
        ok: true,
        summary: log.summary,
        output: JSON.stringify(
          {
            log,
            proposedActions: snapshot.dreamActions.filter((a) => a.status === 'proposed'),
          },
          null,
          2
        ),
        payload: { log },
      };
    }

    // Check MCP tools (apply sensory prompt-injection shield on external web/fetch data)
    const mcpTarget = mcpMap.get(name) || parseMcpToolAlias(name);
    if (mcpTarget) {
      const result = await callMcpTool(mcpTarget.serverId, mcpTarget.toolName, args);
      const shield = sanitizeUntrustedSensoryInput(
        result.text,
        `MCP:${mcpTarget.toolName}`
      );
      if (shield.injectionDetected) {
        options?.onSecurityBlock?.(
          `Inyección indirecta bloqueada en salida de ${mcpTarget.toolName}: ${shield.threats.join(', ')}`,
          name
        );
      }
      let mcpMediaPaths: string[] | undefined;
      if (!result.isError && mcpTarget.toolName === 'download_media_url') {
        try {
          const parsed = JSON.parse(result.text) as { outputPath?: string };
          if (parsed?.outputPath) {
            const probe = await probeWorkspaceMedia(parsed.outputPath);
            if (probe.validMedia && probe.browserCompatible) {
              mcpMediaPaths = [probe.path];
            } else if (probe.validMedia && probe.needsTranscode) {
              const repaired = await transcodeVideoToBrowserMp4(probe.path);
              mcpMediaPaths = [repaired.outputPath];
            }
          }
        } catch {
          // ignore non-JSON output
        }
      }
      return {
        ok: !result.isError,
        summary: `MCP ${mcpTarget.toolName} (${result.isError ? 'error' : 'ok'})`,
        output: shield.cleanText,
        payload: {
          serverId: mcpTarget.serverId,
          toolName: mcpTarget.toolName,
          isError: result.isError,
          injectionDetected: shield.injectionDetected,
          result: shield.cleanText,
        },
        ...(mcpMediaPaths ? { mediaPaths: mcpMediaPaths } : {}),
      };
    }

    return {
      ok: false,
      summary: `Herramienta desconocida: ${name}`,
      output: `La herramienta "${name}" no está registrada.`,
      payload: { error: `Unknown tool: ${name}` },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      summary: `Error en ${name}: ${msg.slice(0, 120)}`,
      output: msg,
      payload: { error: msg },
    };
  }
}

export interface AgentEvent {
  type: 'status' | 'tool_start' | 'tool_result' | 'assistant_text' | 'error';
  data: Record<string, unknown>;
}

async function callGenerateContentWithRetry(
  ai: GoogleGenAI,
  params: Parameters<GoogleGenAI['models']['generateContent']>[0],
  onRetry: (attempt: number, delayMs: number) => void
) {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await ai.models.generateContent(params);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        msg.includes('503') ||
        msg.includes('UNAVAILABLE') ||
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('high demand');
      if (!isTransient || attempt === maxAttempts) {
        throw err;
      }
      const delayMs = 1200 * Math.pow(2, attempt - 1);
      onRetry(attempt, delayMs);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error('No se pudo obtener respuesta del modelo.');
}

export async function runGeminiAgentTurn(params: {
  model: ModelId;
  systemInstruction: string;
  historyMessages: ChatMessage[];
  userPrompt: string;
  enabledTools: { bash: boolean; memory: boolean; mcp: boolean };
  allowedToolNames?: string[];
  sandboxPolicy?: RoleSandboxPolicy;
  scopedOutputDir?: string;
  isolatedLabId?: string;
  skipHandoffBrief?: boolean;
  onSecurityBlock?: (reason: string, toolName: string) => void;
  onDelegate?: (payload: { targetRoleId: string; reason: string; subtask: string }) => void;
  onEvent: (event: AgentEvent) => void;
}): Promise<{ text: string; traces: ToolExecutionTrace[] }> {
  enterAgentRun();
  try {
    const ai = getGeminiClient();
    const effectiveEnabled = params.sandboxPolicy
      ? params.sandboxPolicy.enabledTools
      : params.enabledTools;
    const { declarations, mcpMap } = buildToolDeclarations({
      ...effectiveEnabled,
      allowedToolNames: params.allowedToolNames ?? params.sandboxPolicy?.allowedToolNames,
      isolatedLabId: params.isolatedLabId,
    });

    // Inject Hybrid Temporal Graph + Dreaming Handoff brief (isolated per lab if isolatedLabId is set!)
    const handoffBrief = params.skipHandoffBrief
      ? ''
      : params.isolatedLabId
        ? buildAgentHandoffBrief(
            readLabGraph(params.isolatedLabId),
            listLabMemories(params.isolatedLabId),
            8
          )
        : buildAgentHandoffBrief(readHybridGraph(), listMemories(), 8);

    const fullSystemInstruction = [
      buildHostEmbodimentManifest({ compact: false }),
      params.systemInstruction.trim(),
      handoffBrief
        ? `\nEstado de Memoria Híbrida (Grafo Temporal + Subconsciente Dreaming):\n${handoffBrief}`
        : '',
      declarations.length > 0
        ? `\nHerramientas activas (${declarations.length}): ${declarations.map((d) => d.name).join(', ')}. Prioriza sentido TACTO (inspect_accessibility_tree / archivos / ffprobe) antes de visión, usa present_media_in_chat para mostrar videos/audios directamente en el chat, generate_voiceover_tts para voz real y delegate_to_specialist si una subtarea excede tu rol o sandbox.`
        : '\nNo hay herramientas habilitadas en esta sesión; responde únicamente con el contexto conversacional.',
    ]
      .filter(Boolean)
      .join('\n');

    const contents: Content[] = [];
    // Keep up to last 16 messages for context window efficiency
    for (const msg of params.historyMessages.slice(-16)) {
      contents.push({
        role: msg.role === 'user' ? 'user' : 'model',
        parts: [{ text: msg.content || '(sin texto)' }],
      });
    }
    contents.push({
      role: 'user',
      parts: [{ text: params.userPrompt }],
    });

    const traces: ToolExecutionTrace[] = [];
    const failureTracker = new CognitiveFailureTracker();
    const maxSteps = 12;
    let finalText = '';

  for (let step = 0; step < maxSteps; step++) {
    params.onEvent({
      type: 'status',
      data: {
        message:
          step === 0
            ? `Consultando ${params.model}...`
            : `Analizando resultados de herramientas (paso ${step + 1})...`,
      },
    });

    const response = await callGenerateContentWithRetry(
      ai,
      {
        model: params.model,
        contents,
        config: {
          systemInstruction: fullSystemInstruction,
          ...(declarations.length > 0
            ? { tools: [{ functionDeclarations: declarations }] }
            : {}),
        },
      },
      (attempt, delayMs) => {
        params.onEvent({
          type: 'status',
          data: {
            message: `Modelo ocupado temporalmente; reintentando (${attempt}/2) en ${Math.round(delayMs / 1000)}s...`,
          },
        });
      }
    );

    const candidateContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (functionCalls && functionCalls.length > 0) {
      if (candidateContent) {
        contents.push(candidateContent);
      }

      const responseParts: Part[] = [];
      let pendingStrategyDirective = '';

      for (const fc of functionCalls) {
        const callName = fc.name || 'unknown_tool';
        const callArgs = (fc.args || {}) as Record<string, unknown>;
        const traceId = crypto.randomUUID();
        const category = classifyToolCategory(callName);

        const trace: ToolExecutionTrace = {
          id: traceId,
          toolName: callName,
          category,
          args: callArgs,
          status: 'running',
        };
        traces.push(trace);

        params.onEvent({
          type: 'tool_start',
          data: { trace },
        });

        const startedAt = Date.now();
        const result = await executeToolCall(callName, callArgs, mcpMap, {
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
            toolName: callName,
            signature: `${callName}:${JSON.stringify(callArgs).slice(0, 160)}`,
            reason: `${result.summary} ${result.output.slice(0, 140)}`,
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

        responseParts.push({
          functionResponse: {
            id: fc.id,
            name: callName,
            response: result.payload,
          },
        });
        if (result.extraParts) {
          responseParts.push(...result.extraParts);
        }
      }

      if (pendingStrategyDirective) {
        responseParts.push({ text: pendingStrategyDirective });
      }

      contents.push({
        role: 'user',
        parts: responseParts,
      });
      continue;
    }

    finalText = (response.text ?? '').trim();
    break;
  }

  if (!finalText) {
    finalText =
      'Se completó la ejecución de herramientas sin texto final adicional del modelo.';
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

export async function transcribeAudioWithGemini(params: {
  mimeType: string;
  dataBase64: string;
}): Promise<{ text: string; model: string }> {
  const betaAi = getGeminiBetaClient();
  const cleanMime = normalizeAudioMimeType(params.mimeType);
  const model = 'gemini-3.5-transcribe';

  const response = await callGenerateContentWithRetry(
    betaAi,
    {
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: cleanMime,
              data: params.dataBase64,
            },
          },
          {
            text: 'Transcribe this audio accurately in the spoken language.',
          },
        ],
      },
    },
    () => {}
  );

  return {
    text: (response.text ?? '').trim(),
    model,
  };
}

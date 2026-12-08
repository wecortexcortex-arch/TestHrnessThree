import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { ChatSession, McpServerConfig, MemoryEntry } from '../src/types';

export const PROJECT_ROOT = process.cwd();
export const WORKSPACE_DIR = path.resolve(PROJECT_ROOT, 'workspace');
export const AGENT_DATA_DIR = path.resolve(PROJECT_ROOT, '.agent-data');

const MEMORY_FILE = path.join(AGENT_DATA_DIR, 'memory.json');
const SESSIONS_FILE = path.join(AGENT_DATA_DIR, 'sessions.json');
const MCP_SERVERS_FILE = path.join(AGENT_DATA_DIR, 'mcp-servers.json');

export function ensureDirectories(): void {
  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });
  fs.mkdirSync(AGENT_DATA_DIR, { recursive: true });
}

function readJsonFile<T>(filePath: string, fallback: T): T {
  ensureDirectories();
  if (!fs.existsSync(filePath)) {
    return fallback;
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonFile<T>(filePath: string, data: T): void {
  ensureDirectories();
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
}

// --- Memory Store ---

function getInitialMemories(): MemoryEntry[] {
  const now = new Date().toISOString();
  return [
    {
      id: crypto.randomUUID(),
      key: 'entorno_ejecucion',
      category: 'sistema',
      content: `Directorio de trabajo sandbox: ${WORKSPACE_DIR}. Herramientas disponibles: bash shell, lectura/escritura de archivos y clientes MCP.`,
      tags: ['workspace', 'bash', 'mcp'],
      source: 'sistema',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export function listMemories(): MemoryEntry[] {
  if (!fs.existsSync(MEMORY_FILE)) {
    const initial = getInitialMemories();
    writeJsonFile(MEMORY_FILE, initial);
    return initial;
  }
  return readJsonFile<MemoryEntry[]>(MEMORY_FILE, []);
}

export function getMemoryByKey(key: string): MemoryEntry | undefined {
  const entries = listMemories();
  const normalized = key.trim().toLowerCase();
  return entries.find((e) => e.key.toLowerCase() === normalized || e.id === key);
}

export function upsertMemory(input: {
  id?: string;
  key: string;
  category?: string;
  content: string;
  tags?: string[];
  source?: 'usuario' | 'agente' | 'sistema';
}): MemoryEntry {
  const entries = listMemories();
  const now = new Date().toISOString();
  const cleanKey = input.key.trim();
  const existingIdx = entries.findIndex(
    (e) => (input.id && e.id === input.id) || e.key.toLowerCase() === cleanKey.toLowerCase()
  );

  if (existingIdx >= 0) {
    const prev = entries[existingIdx];
    const updated: MemoryEntry = {
      ...prev,
      key: cleanKey,
      category: input.category?.trim() || prev.category || 'general',
      content: input.content,
      tags: input.tags ?? prev.tags,
      source: input.source ?? prev.source,
      updatedAt: now,
    };
    entries[existingIdx] = updated;
    writeJsonFile(MEMORY_FILE, entries);
    return updated;
  }

  const created: MemoryEntry = {
    id: crypto.randomUUID(),
    key: cleanKey,
    category: input.category?.trim() || 'general',
    content: input.content,
    tags: input.tags ?? [],
    source: input.source ?? 'usuario',
    createdAt: now,
    updatedAt: now,
  };
  entries.unshift(created);
  writeJsonFile(MEMORY_FILE, entries);
  return created;
}

export function deleteMemory(idOrKey: string): boolean {
  const entries = listMemories();
  const normalized = idOrKey.trim().toLowerCase();
  const next = entries.filter(
    (e) => e.id !== idOrKey && e.key.toLowerCase() !== normalized
  );
  if (next.length === entries.length) return false;
  writeJsonFile(MEMORY_FILE, next);
  return true;
}

// --- Chat Sessions ---

export function createDefaultSession(title = 'Nueva conversación'): ChatSession {
  const now = new Date().toISOString();
  return {
    id: crypto.randomUUID(),
    title,
    model: 'local-qwen3.5-2b-heretic',
    systemInstruction:
      'Eres un agente técnico autónomo con acceso directo a una terminal Bash en ./workspace, un almacén de Memoria persistente y herramientas de servidores MCP conectados. Responde en español con claridad, verifica resultados reales de las herramientas antes de concluir y guarda hallazgos importantes en memoria cuando corresponda.',
    enabledTools: {
      bash: true,
      memory: true,
      mcp: true,
    },
    messages: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function listSessions(): ChatSession[] {
  if (!fs.existsSync(SESSIONS_FILE)) {
    const initial = [createDefaultSession('Sesión inicial')];
    writeJsonFile(SESSIONS_FILE, initial);
    return initial;
  }
  const sessions = readJsonFile<ChatSession[]>(SESSIONS_FILE, []);
  if (sessions.length === 0) {
    const initial = [createDefaultSession('Sesión inicial')];
    writeJsonFile(SESSIONS_FILE, initial);
    return initial;
  }
  return sessions;
}

export function getSession(sessionId: string): ChatSession | undefined {
  return listSessions().find((s) => s.id === sessionId);
}

export function saveSession(session: ChatSession): ChatSession {
  const sessions = listSessions();
  const idx = sessions.findIndex((s) => s.id === session.id);
  const updated = { ...session, updatedAt: new Date().toISOString() };
  if (idx >= 0) {
    sessions[idx] = updated;
  } else {
    sessions.unshift(updated);
  }
  writeJsonFile(SESSIONS_FILE, sessions);
  return updated;
}

export function deleteSession(sessionId: string): ChatSession[] {
  const sessions = listSessions().filter((s) => s.id !== sessionId);
  const finalSessions = sessions.length > 0 ? sessions : [createDefaultSession('Sesión inicial')];
  writeJsonFile(SESSIONS_FILE, finalSessions);
  return finalSessions;
}

// --- MCP Server Registry ---

function getTsxExecutable(): string {
  const localTsx = path.resolve(PROJECT_ROOT, 'node_modules', '.bin', 'tsx');
  if (fs.existsSync(localTsx)) {
    return localTsx;
  }
  return 'npx';
}

function getDefaultMcpServers(): McpServerConfig[] {
  const tsxBin = getTsxExecutable();
  const builtinScript = path.resolve(PROJECT_ROOT, 'server', 'mcpBuiltinServer.ts');
  const args = tsxBin === 'npx' ? ['--yes', 'tsx', builtinScript] : [builtinScript];

  return [
    {
      id: 'drive_sys_mcp',
      name: 'Herramientas Drive y Sistema',
      description:
        'Servidor MCP local por stdio para descargar archivos de Google Drive, inspeccionar archivos ZIP, consultar diagnósticos del sistema y peticiones HTTP.',
      transport: 'stdio',
      command: tsxBin,
      args,
      enabled: true,
      builtin: true,
    },
  ];
}

export function listMcpServerConfigs(): McpServerConfig[] {
  if (!fs.existsSync(MCP_SERVERS_FILE)) {
    const defaults = getDefaultMcpServers();
    writeJsonFile(MCP_SERVERS_FILE, defaults);
    return defaults;
  }
  const configs = readJsonFile<McpServerConfig[]>(MCP_SERVERS_FILE, []);
  if (!configs.some((c) => c.id === 'drive_sys_mcp')) {
    const merged = [...getDefaultMcpServers(), ...configs];
    writeJsonFile(MCP_SERVERS_FILE, merged);
    return merged;
  }
  return configs;
}

export function saveMcpServerConfig(config: McpServerConfig): McpServerConfig[] {
  const configs = listMcpServerConfigs();
  const idx = configs.findIndex((c) => c.id === config.id);
  if (idx >= 0) {
    configs[idx] = config;
  } else {
    configs.push(config);
  }
  writeJsonFile(MCP_SERVERS_FILE, configs);
  return configs;
}

export function deleteMcpServerConfig(serverId: string): McpServerConfig[] {
  const configs = listMcpServerConfigs().filter((c) => c.id !== serverId || c.builtin);
  writeJsonFile(MCP_SERVERS_FILE, configs);
  return configs;
}

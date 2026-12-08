import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { McpServerConfig, McpServerStatus, McpToolInfo } from '../src/types';
import {
  deleteMcpServerConfig,
  listMcpServerConfigs,
  saveMcpServerConfig,
} from './storage';

interface ActiveMcpConnection {
  client: Client;
  tools: McpToolInfo[];
  lastCheckedAt: string;
}

const activeConnections = new Map<string, ActiveMcpConnection>();
const lastErrors = new Map<string, string>();

export async function connectMcpServer(serverId: string): Promise<McpServerStatus> {
  const configs = listMcpServerConfigs();
  const config = configs.find((c) => c.id === serverId);
  if (!config) {
    throw new Error(`Servidor MCP no encontrado: ${serverId}`);
  }

  // Close existing connection if present
  await disconnectMcpServer(serverId);

  const client = new Client(
    { name: 'consola-agente-host', version: '1.0.0' },
    { capabilities: {} }
  );

  try {
    if (config.transport === 'stdio') {
      if (!config.command) {
        throw new Error('El servidor stdio requiere un comando ejecutable.');
      }
      const envVars: Record<string, string> = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (typeof v === 'string') envVars[k] = v;
      }
      if (config.env) {
        Object.assign(envVars, config.env);
      }

      const transport = new StdioClientTransport({
        command: config.command,
        args: config.args || [],
        env: envVars,
        cwd: process.cwd(),
      });
      await client.connect(transport);
    } else if (config.transport === 'http') {
      if (!config.url) throw new Error('El servidor HTTP requiere una URL.');
      const transport = new StreamableHTTPClientTransport(new URL(config.url));
      await client.connect(transport);
    } else if (config.transport === 'sse') {
      if (!config.url) throw new Error('El servidor SSE requiere una URL.');
      const transport = new SSEClientTransport(new URL(config.url));
      await client.connect(transport);
    }

    const toolsResult = await client.listTools();
    const tools: McpToolInfo[] = (toolsResult.tools || []).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: t.inputSchema as Record<string, unknown> | undefined,
    }));

    const now = new Date().toISOString();
    activeConnections.set(serverId, {
      client,
      tools,
      lastCheckedAt: now,
    });
    lastErrors.delete(serverId);

    if (!config.enabled) {
      saveMcpServerConfig({ ...config, enabled: true });
    }

    return {
      ...config,
      enabled: true,
      connected: true,
      tools,
      lastCheckedAt: now,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    lastErrors.set(serverId, message);
    try {
      await client.close();
    } catch {
      // ignore close cleanup errors
    }
    return {
      ...config,
      connected: false,
      error: message,
      tools: [],
      lastCheckedAt: new Date().toISOString(),
    };
  }
}

export async function disconnectMcpServer(serverId: string): Promise<void> {
  const existing = activeConnections.get(serverId);
  if (existing) {
    activeConnections.delete(serverId);
    try {
      await existing.client.close();
    } catch {
      // ignore
    }
  }
}

export async function initDefaultMcpServers(): Promise<void> {
  const configs = listMcpServerConfigs();
  for (const cfg of configs) {
    if (cfg.enabled) {
      await connectMcpServer(cfg.id);
    }
  }
}

export function getMcpServerStatuses(): McpServerStatus[] {
  const configs = listMcpServerConfigs();
  return configs.map((cfg) => {
    const active = activeConnections.get(cfg.id);
    return {
      ...cfg,
      connected: Boolean(active),
      error: lastErrors.get(cfg.id),
      tools: active?.tools || [],
      lastCheckedAt: active?.lastCheckedAt,
    };
  });
}

export function listAllConnectedMcpTools(): Array<{
  serverId: string;
  serverName: string;
  tool: McpToolInfo;
}> {
  const configs = listMcpServerConfigs();
  const result: Array<{ serverId: string; serverName: string; tool: McpToolInfo }> = [];
  for (const cfg of configs) {
    if (!cfg.enabled) continue;
    const active = activeConnections.get(cfg.id);
    if (!active) continue;
    for (const tool of active.tools) {
      result.push({ serverId: cfg.id, serverName: cfg.name, tool });
    }
  }
  return result;
}

export async function callMcpTool(
  serverId: string,
  toolName: string,
  args: Record<string, unknown> = {}
): Promise<{ isError: boolean; text: string; raw: unknown }> {
  let active = activeConnections.get(serverId);
  if (!active) {
    const status = await connectMcpServer(serverId);
    if (!status.connected) {
      throw new Error(status.error || `No se pudo conectar al servidor MCP ${serverId}`);
    }
    active = activeConnections.get(serverId);
  }
  if (!active) {
    throw new Error(`Servidor MCP no conectado: ${serverId}`);
  }

  const response = await active.client.callTool({
    name: toolName,
    arguments: args,
  });

  const parts = Array.isArray(response.content) ? response.content : [];
  const textParts = parts
    .map((p: Record<string, unknown>) => {
      if (p.type === 'text' && typeof p.text === 'string') return p.text;
      return JSON.stringify(p);
    })
    .filter(Boolean);

  return {
    isError: Boolean(response.isError),
    text: textParts.join('\n') || JSON.stringify(response, null, 2),
    raw: response,
  };
}

export async function addOrUpdateMcpServer(config: McpServerConfig): Promise<McpServerStatus[]> {
  saveMcpServerConfig(config);
  if (config.enabled) {
    await connectMcpServer(config.id);
  } else {
    await disconnectMcpServer(config.id);
  }
  return getMcpServerStatuses();
}

export async function removeMcpServer(serverId: string): Promise<McpServerStatus[]> {
  await disconnectMcpServer(serverId);
  deleteMcpServerConfig(serverId);
  return getMcpServerStatuses();
}

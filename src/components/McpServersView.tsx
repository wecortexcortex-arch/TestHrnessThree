import { AlertCircle, CheckCircle2, Loader2, Play, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { McpServerStatus, McpTransportType } from '../types';

interface McpServersViewProps {
  servers: McpServerStatus[];
  onConnect: (id: string) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
  onAddServer: (payload: {
    name: string;
    description: string;
    transport: McpTransportType;
    command?: string;
    args?: string;
    url?: string;
  }) => Promise<void>;
  onRemoveServer: (id: string) => Promise<void>;
  onCallTool: (
    serverId: string,
    toolName: string,
    args: Record<string, unknown>
  ) => Promise<{ isError: boolean; text: string }>;
}

export function McpServersView({
  servers,
  onConnect,
  onDisconnect,
  onAddServer,
  onRemoveServer,
  onCallTool,
}: McpServersViewProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [transport, setTransport] = useState<McpTransportType>('stdio');
  const [command, setCommand] = useState('');
  const [args, setArgs] = useState('');
  const [url, setUrl] = useState('');
  const [adding, setAdding] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Direct MCP Tool Invocation Tester
  const [selectedTool, setSelectedTool] = useState<{
    serverId: string;
    toolName: string;
  } | null>(null);
  const [argsJson, setArgsJson] = useState('{}');
  const [calling, setCalling] = useState(false);
  const [callOutput, setCallOutput] = useState<{ isError: boolean; text: string } | null>(null);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('El nombre del servidor es obligatorio.');
      return;
    }
    if (transport === 'stdio' && !command.trim()) {
      setFormError('Un servidor stdio requiere un comando ejecutable.');
      return;
    }
    if ((transport === 'http' || transport === 'sse') && !url.trim()) {
      setFormError('Un servidor HTTP o SSE requiere una URL.');
      return;
    }
    setAdding(true);
    setFormError(null);
    try {
      await onAddServer({
        name: name.trim(),
        description: description.trim(),
        transport,
        command: transport === 'stdio' ? command.trim() : undefined,
        args: transport === 'stdio' ? args.trim() : undefined,
        url: transport !== 'stdio' ? url.trim() : undefined,
      });
      setName('');
      setDescription('');
      setCommand('');
      setArgs('');
      setUrl('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setAdding(false);
    }
  };

  const handleInvokeTool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTool) return;
    setCalling(true);
    setCallOutput(null);
    try {
      const parsed = argsJson.trim() ? JSON.parse(argsJson) : {};
      const res = await onCallTool(selectedTool.serverId, selectedTool.toolName, parsed);
      setCallOutput(res);
    } catch (err) {
      setCallOutput({
        isError: true,
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setCalling(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row h-full min-h-0 bg-slate-50 overflow-hidden">
      {/* Left: Registered MCP Servers & Tools */}
      <div className="flex-1 flex flex-col min-w-0 border-b lg:border-b-0 lg:border-r border-slate-200 overflow-y-auto">
        <div className="px-6 py-4 bg-white border-b border-slate-200">
          <h1 className="text-base font-semibold text-slate-900">Servidores MCP</h1>
          <p className="text-xs text-slate-500">
            Todas las herramientas de servidores MCP conectados se exponen automáticamente al agente al enviar prompts.
          </p>
        </div>

        <div className="p-6 space-y-4">
          {servers.map((srv) => (
            <div
              key={srv.id}
              className="bg-white border border-slate-200 rounded-lg overflow-hidden"
            >
              <div className="p-4 flex flex-wrap items-start justify-between gap-4 border-b border-slate-100">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Plug className="w-4 h-4 text-slate-500 shrink-0" aria-hidden="true" />
                    <h2 className="text-sm font-semibold text-slate-900">{srv.name}</h2>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono">{srv.transport}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono truncate max-w-md">
                      {srv.transport === 'stdio'
                        ? `${srv.command} ${(srv.args || []).join(' ')}`
                        : srv.url}
                    </span>
                    <span aria-hidden="true">·</span>
                    {srv.connected ? (
                      <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Conectado</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                        <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Desconectado</span>
                      </span>
                    )}
                  </div>
                  {srv.description && (
                    <p className="text-xs text-slate-600 pt-1">{srv.description}</p>
                  )}
                  {srv.error && (
                    <p className="text-xs font-mono text-red-700 bg-red-50 border border-red-200 rounded p-2 mt-2">
                      {srv.error}
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {srv.connected ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onConnect(srv.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Reconectar</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onDisconnect(srv.id)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 cursor-pointer"
                      >
                        Desconectar
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onConnect(srv.id)}
                      className="px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 cursor-pointer"
                    >
                      Conectar
                    </button>
                  )}

                  {!srv.builtin && (
                    <button
                      type="button"
                      onClick={() => onRemoveServer(srv.id)}
                      aria-label={`Eliminar servidor '${srv.name}'`}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>

              {srv.tools.length > 0 && (
                <div className="divide-y divide-slate-100">
                  {srv.tools.map((tool) => (
                    <div
                      key={tool.name}
                      className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-mono font-semibold text-slate-900">
                          {tool.name}
                        </div>
                        {tool.description && (
                          <div className="text-xs text-slate-600 mt-0.5">
                            {tool.description}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedTool({ serverId: srv.id, toolName: tool.name });
                          setCallOutput(null);
                          if (tool.name === 'fetch_google_drive_file') {
                            setArgsJson(
                              JSON.stringify(
                                {
                                  urlOrId:
                                    'https://drive.google.com/file/d/1jJ1Ta1PNxQd_4CiUhE9bGB11WihV2gvV/view?usp=drive_link',
                                },
                                null,
                                2
                              )
                            );
                          } else {
                            setArgsJson('{}');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 border border-blue-200 bg-blue-50/50 rounded-md hover:bg-blue-50 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3 h-3" aria-hidden="true" />
                        <span>Invocar</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Right: Direct Tool Invocation Tester + Add Custom Server */}
      <div className="w-full lg:w-96 shrink-0 bg-white p-6 overflow-y-auto space-y-8">
        {selectedTool && (
          <section className="space-y-3 pb-6 border-b border-slate-200">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Invocar {selectedTool.toolName}
              </h2>
              <button
                type="button"
                onClick={() => setSelectedTool(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
            <form onSubmit={handleInvokeTool} className="space-y-3">
              <div>
                <label htmlFor="mcp-args-json" className="block text-xs font-medium text-slate-700 mb-1">
                  Argumentos JSON
                </label>
                <textarea
                  id="mcp-args-json"
                  rows={5}
                  value={argsJson}
                  onChange={(e) => setArgsJson(e.target.value)}
                  className="w-full p-2.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>
              <button
                type="submit"
                disabled={calling}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
              >
                {calling ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="w-4 h-4" aria-hidden="true" />
                )}
                <span>{calling ? 'Invocando...' : 'Ejecutar herramienta MCP'}</span>
              </button>
            </form>

            {callOutput && (
              <div className="space-y-1">
                <div className={`text-xs font-medium ${callOutput.isError ? 'text-red-700' : 'text-emerald-700'}`}>
                  {callOutput.isError ? 'Error en respuesta MCP' : 'Respuesta MCP'}
                </div>
                <pre className="p-3 bg-slate-900 text-slate-100 rounded-lg text-xs font-mono overflow-x-auto max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                  {callOutput.text}
                </pre>
              </div>
            )}
          </section>
        )}

        <section className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-900">Agregar servidor MCP</h2>
          <form onSubmit={handleAdd} className="space-y-3">
            <div>
              <label htmlFor="mcp-name" className="block text-xs font-medium text-slate-700 mb-1">
                Nombre
              </label>
              <input
                id="mcp-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej. Servidor Postgres o Filesystem"
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
              />
            </div>

            <div>
              <label htmlFor="mcp-transport" className="block text-xs font-medium text-slate-700 mb-1">
                Transporte
              </label>
              <select
                id="mcp-transport"
                value={transport}
                onChange={(e) => setTransport(e.target.value as McpTransportType)}
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
              >
                <option value="stdio">stdio (proceso local)</option>
                <option value="http">Streamable HTTP</option>
                <option value="sse">SSE (Server-Sent Events)</option>
              </select>
            </div>

            {transport === 'stdio' ? (
              <>
                <div>
                  <label htmlFor="mcp-cmd" className="block text-xs font-medium text-slate-700 mb-1">
                    Comando
                  </label>
                  <input
                    id="mcp-cmd"
                    type="text"
                    value={command}
                    onChange={(e) => setCommand(e.target.value)}
                    placeholder="npx"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                  />
                </div>
                <div>
                  <label htmlFor="mcp-args" className="block text-xs font-medium text-slate-700 mb-1">
                    Argumentos (separados por espacio)
                  </label>
                  <input
                    id="mcp-args"
                    type="text"
                    value={args}
                    onChange={(e) => setArgs(e.target.value)}
                    placeholder="-y @modelcontextprotocol/server-everything"
                    className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                  />
                </div>
              </>
            ) : (
              <div>
                <label htmlFor="mcp-url" className="block text-xs font-medium text-slate-700 mb-1">
                  URL del servidor MCP
                </label>
                <input
                  id="mcp-url"
                  type="url"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://mi-servidor-mcp.ejemplo/mcp"
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
                />
              </div>
            )}

            <div>
              <label htmlFor="mcp-desc" className="block text-xs font-medium text-slate-700 mb-1">
                Descripción opcional
              </label>
              <input
                id="mcp-desc"
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Propósito del servidor MCP"
                className="w-full px-3 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus:bg-white"
              />
            </div>

            {formError && (
              <div className="p-2.5 bg-red-50 border border-red-200 rounded-md text-xs text-red-700">
                {formError}
              </div>
            )}

            <button
              type="submit"
              disabled={adding}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{adding ? 'Conectando...' : 'Registrar y conectar'}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

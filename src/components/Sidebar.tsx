import { Clapperboard, Database, FolderOpen, MessageSquare, Plug, Terminal, Trash2 } from 'lucide-react';
import type { ChatSession, McpServerStatus, ViewTab } from '../types';

interface SidebarProps {
  sessions: ChatSession[];
  activeSessionId: string;
  onSelectSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  memoryCount: number;
  workspaceFileCount: number;
  labScenesProgress?: string;
  mcpServers: McpServerStatus[];
  enabledTools: { bash: boolean; memory: boolean; mcp: boolean };
  onToggleTool: (tool: 'bash' | 'memory' | 'mcp') => void;
  onNavigateTab: (tab: ViewTab) => void;
}

export function Sidebar({
  sessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  memoryCount,
  workspaceFileCount,
  labScenesProgress,
  mcpServers,
  enabledTools,
  onToggleTool,
  onNavigateTab,
}: SidebarProps) {
  const connectedMcpCount = mcpServers.filter((s) => s.connected).length;
  const totalMcpTools = mcpServers.reduce((acc, s) => acc + (s.connected ? s.tools.length : 0), 0);

  return (
    <aside className="w-64 shrink-0 border-r border-slate-200 bg-white flex flex-col h-full overflow-hidden">
      <div className="p-4 border-b border-slate-200">
        <h2 className="text-xs font-semibold text-slate-500 tracking-wide mb-3">
          Capacidades del agente
        </h2>
        <div className="space-y-2">
          <label className="flex items-center justify-between gap-2 text-sm text-slate-800 cursor-pointer py-1">
            <span className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Bash Shell</span>
            </span>
            <input
              type="checkbox"
              checked={enabledTools.bash}
              onChange={() => onToggleTool('bash')}
              className="h-4 w-4 accent-blue-600 rounded cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-2 text-sm text-slate-800 cursor-pointer py-1">
            <span className="flex items-center gap-2">
              <Database className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Memoria</span>
            </span>
            <input
              type="checkbox"
              checked={enabledTools.memory}
              onChange={() => onToggleTool('memory')}
              className="h-4 w-4 accent-blue-600 rounded cursor-pointer"
            />
          </label>

          <label className="flex items-center justify-between gap-2 text-sm text-slate-800 cursor-pointer py-1">
            <span className="flex items-center gap-2">
              <Plug className="w-4 h-4 text-slate-500" aria-hidden="true" />
              <span>Invocación MCP</span>
            </span>
            <input
              type="checkbox"
              checked={enabledTools.mcp}
              onChange={() => onToggleTool('mcp')}
              className="h-4 w-4 accent-blue-600 rounded cursor-pointer"
            />
          </label>
        </div>
      </div>

      <div className="p-4 border-b border-slate-200 space-y-2">
        <h2 className="text-xs font-semibold text-slate-500 tracking-wide mb-2">
          Estado del entorno
        </h2>
        <button
          type="button"
          onClick={() => onNavigateTab('lab')}
          className="w-full flex items-center justify-between text-xs text-slate-700 hover:text-blue-700 py-1 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Clapperboard className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Laboratorio 3D</span>
          </span>
          <span className="font-mono tabular-nums font-medium">{labScenesProgress || '0/0'}</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('memory')}
          className="w-full flex items-center justify-between text-xs text-slate-700 hover:text-blue-700 py-1 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Database className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Registros en memoria</span>
          </span>
          <span className="font-mono tabular-nums font-medium">{memoryCount}</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('bash')}
          className="w-full flex items-center justify-between text-xs text-slate-700 hover:text-blue-700 py-1 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <FolderOpen className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>Archivos en workspace</span>
          </span>
          <span className="font-mono tabular-nums font-medium">{workspaceFileCount}</span>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('mcp')}
          className="w-full flex items-center justify-between text-xs text-slate-700 hover:text-blue-700 py-1 cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Plug className="w-3.5 h-3.5 text-slate-400" aria-hidden="true" />
            <span>MCP activos</span>
          </span>
          <span className="font-mono tabular-nums font-medium">
            {connectedMcpCount} ({totalMcpTools} tools)
          </span>
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        <h2 className="px-2 text-xs font-semibold text-slate-500 tracking-wide mb-2">
          Sesiones ({sessions.length})
        </h2>
        <ul className="space-y-1">
          {sessions.map((s) => {
            const isActive = s.id === activeSessionId;
            return (
              <li key={s.id} className="group flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession(s.id);
                    onNavigateTab('chat');
                  }}
                  className={`flex-1 flex items-center gap-2 px-2.5 py-2 rounded-lg text-left text-sm transition-colors min-w-0 cursor-pointer ${
                    isActive
                      ? 'bg-slate-100 text-slate-900 font-medium'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                  <span className="truncate">{s.title}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(s.id)}
                  aria-label={`Eliminar sesión '${s.title}'`}
                  className="p-1.5 text-slate-400 hover:text-red-600 rounded-md opacity-70 group-hover:opacity-100 transition-opacity cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}

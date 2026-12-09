import { Plus } from 'lucide-react';
import type { ViewTab } from '../types';

interface TopBarProps {
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  onNewSession: () => void;
}

const NAV_TABS: Array<{ id: ViewTab; label: string }> = [
  { id: 'chat', label: 'Conversación' },
  { id: 'lab', label: 'Laboratorio' },
  { id: 'bash', label: 'Terminal Bash' },
  { id: 'memory', label: 'Memoria' },
  { id: 'mcp', label: 'Servidores MCP' },
];

export function TopBar({ activeTab, onSelectTab, onNewSession }: TopBarProps) {
  return (
    <div className="shrink-0 bg-white border-b border-slate-200">
      <header className="h-12 md:h-14 px-4 md:px-6 flex items-center justify-between gap-4 md:gap-8">
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            onSelectTab('chat');
          }}
          className="text-base md:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Consola Agente
        </a>

        <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-6">
          {NAV_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onSelectTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`py-4 text-sm font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
                  isActive
                    ? 'border-blue-600 text-slate-900'
                    : 'border-transparent text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onNewSession}
            className="inline-flex items-center gap-1.5 px-3 md:px-4 py-1.5 md:py-2 text-xs md:text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Nueva sesión</span>
          </button>
        </div>
      </header>

      <nav
        aria-label="Navegación móvil"
        className="md:hidden flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1 border-t border-slate-100"
      >
        {NAV_TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectTab(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`py-1.5 text-[11px] font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'border-blue-600 text-slate-900'
                  : 'border-transparent text-slate-600'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>
    </div>
  );
}

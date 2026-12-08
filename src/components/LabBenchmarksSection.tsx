import { Activity, CheckCircle2, Loader2, Play, Search, XCircle } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { StressBenchmarkBlockId, StressBenchmarkSuiteReport } from '../types';

interface LabBenchmarksSectionProps {
  onRunStressBenchmarks: (
    block?: StressBenchmarkBlockId
  ) => Promise<StressBenchmarkSuiteReport>;
}

const BLOCK_LABELS: Array<{ id: StressBenchmarkBlockId; shortLabel: string; title: string }> = [
  { id: 1, shortLabel: 'Bloque 1 · Caídas/SIGKILL', title: 'Persistencia y Recuperación' },
  { id: 2, shortLabel: 'Bloque 2 · Concurrencia', title: 'Concurrencia Optimista' },
  { id: 3, shortLabel: 'Bloque 3 · Tokens/KV', title: 'Ahorro de Tokens y KV-Cache' },
  { id: 4, shortLabel: 'Bloque 4 · Sleep-Time', title: 'Dreaming Autónomo' },
  { id: 5, shortLabel: 'Bloque 5 · Seguridad/Ruptura', title: 'Sandboxing y Ruptura' },
];

export function LabBenchmarksSection({ onRunStressBenchmarks }: LabBenchmarksSectionProps) {
  const [runningScope, setRunningScope] = useState<'all' | StressBenchmarkBlockId | null>(null);
  const [report, setReport] = useState<StressBenchmarkSuiteReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedBlockTab, setSelectedBlockTab] = useState<'all' | StressBenchmarkBlockId>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed_or_limit'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const handleRun = async (block?: StressBenchmarkBlockId) => {
    if (runningScope !== null) return;
    setRunningScope(block ?? 'all');
    setError(null);
    try {
      const nextReport = await onRunStressBenchmarks(block);
      setReport(nextReport);
      setSelectedBlockTab(block ?? 'all');
      setStatusFilter('all');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunningScope(null);
    }
  };

  const filteredRows = useMemo(() => {
    if (!report) return [];
    const q = searchQuery.trim().toLowerCase();
    return report.results.filter((row) => {
      if (selectedBlockTab !== 'all' && row.blockId !== selectedBlockTab) return false;
      if (statusFilter === 'passed' && !row.passed) return false;
      if (statusFilter === 'failed_or_limit' && row.passed && !row.breakPointNote) return false;
      if (
        q &&
        !row.name.toLowerCase().includes(q) &&
        !row.category.toLowerCase().includes(q) &&
        !row.detail.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [report, selectedBlockTab, statusFilter, searchQuery]);

  const isBusy = runningScope !== null;

  return (
    <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-5">
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-100">
        <div className="space-y-1 max-w-3xl">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Activity className="w-4 h-4 text-blue-600 shrink-0" aria-hidden="true" />
            <span>5 bloques</span>
            <span aria-hidden="true">·</span>
            <span>20 pruebas por bloque</span>
            <span aria-hidden="true">·</span>
            <span>SIGKILL, STL/FFmpeg reales, concurrencia y ruptura de contexto</span>
          </div>
          <h3 className="text-base font-semibold text-slate-900">
            Suite de 100 Benchmarks de Estrés Multiagente
          </h3>
          <p className="text-xs text-slate-500 leading-relaxed">
            Mide recuperación real tras caída del proceso sin reenviar historial (anillo 3D STL y video 25s FFmpeg), ráfagas paralelas sobre el grafo temporal, ahorro de tokens con caché KV, consolidación en tiempo muerto (Dreaming) y umbrales reales de saturación.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isBusy}
            onClick={() => handleRun(undefined)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            {runningScope === 'all' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>
              {runningScope === 'all' ? 'Ejecutando 100 pruebas...' : 'Ejecutar 100 benchmarks'}
            </span>
          </button>
        </div>
      </div>

      {/* Individual block launch bar */}
      <div className="flex flex-wrap items-center gap-2">
        {BLOCK_LABELS.map((blk) => (
          <button
            key={blk.id}
            type="button"
            disabled={isBusy}
            onClick={() => handleRun(blk.id)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-lg hover:bg-slate-100 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
          >
            {runningScope === blk.id && (
              <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
            )}
            <span>{blk.shortLabel}</span>
          </button>
        ))}
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Loading skeleton */}
      {isBusy && !report && (
        <div className="space-y-2 py-4" aria-live="polite">
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
          <div className="h-10 bg-slate-100 rounded animate-pulse" />
        </div>
      )}

      {/* Empty state */}
      {!report && !isBusy && (
        <div className="py-8 px-4 border border-dashed border-slate-200 rounded-lg text-center space-y-2">
          <p className="text-sm font-medium text-slate-800">
            Aún no se ha ejecutado la batería de estrés de 100 pruebas.
          </p>
          <p className="text-xs text-slate-500 max-w-xl mx-auto">
            Pulsa «Ejecutar 100 benchmarks» para lanzar los 5 bloques en un sandbox aislado (con procesos SIGKILL reales y validación FFprobe/STL) o selecciona un bloque específico arriba.
          </p>
        </div>
      )}

      {/* Populated report */}
      {report && (
        <div className="space-y-5">
          {/* 4-column KPI strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Pruebas superadas</div>
              <div className="text-base font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {report.totalPassed}/{report.totalTests} ({report.passRatePct}%)
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Ahorro real de tokens</div>
              <div className="text-base font-mono font-semibold text-emerald-700 tabular-nums mt-0.5">
                {report.avgTokenSavingsPct}%
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Historial vs Stateless</div>
              <div className="text-base font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {report.totalHistoryTokens.toLocaleString('es-ES')} →{' '}
                {report.totalHandoffTokens.toLocaleString('es-ES')} tok
              </div>
            </div>
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
              <div className="text-[11px] text-slate-500">Tiempo total de suite</div>
              <div className="text-base font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
                {(report.totalDurationMs / 1000).toFixed(2)} s
              </div>
            </div>
          </div>

          {/* Per-block summary */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
            {report.blocks.map((blk) => (
              <div
                key={blk.blockId}
                className="p-3 bg-slate-50/70 border border-slate-200 rounded-lg space-y-1 text-xs"
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                  <span className="font-semibold text-slate-800">Bloque {blk.blockId}</span>
                  <span className={blk.passed === blk.total ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                    {blk.passed}/{blk.total}
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 line-clamp-2">{blk.objective}</div>
                <div className="flex items-center justify-between pt-1 text-[11px] font-mono text-slate-500 tabular-nums">
                  <span>-{blk.avgTokenSavingsPct}% tok</span>
                  <span>{blk.durationMs.toFixed(0)} ms</span>
                </div>
              </div>
            ))}
          </div>

          {/* Measured context-break / saturation thresholds */}
          {report.contextBreakThresholds.length > 0 && (
            <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg space-y-1.5">
              <div className="text-xs font-semibold text-slate-900">
                Puntos de saturación / límites de contexto medidos ({report.contextBreakThresholds.length})
              </div>
              <ul className="space-y-1 text-xs text-slate-700 font-mono">
                {report.contextBreakThresholds.map((th, idx) => (
                  <li key={idx}>· {th}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              <button
                type="button"
                onClick={() => setSelectedBlockTab('all')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                  selectedBlockTab === 'all'
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos ({report.results.length})
              </button>
              {report.blocks.map((blk) => (
                <button
                  key={blk.blockId}
                  type="button"
                  onClick={() => setSelectedBlockTab(blk.blockId)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap tabular-nums ${
                    selectedBlockTab === blk.blockId
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  B{blk.blockId} ({blk.passed}/{blk.total})
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setStatusFilter('all')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    statusFilter === 'all'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todas
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('passed')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    statusFilter === 'passed'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Superadas
                </button>
                <button
                  type="button"
                  onClick={() => setStatusFilter('failed_or_limit')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
                    statusFilter === 'failed_or_limit'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Fallos / Límites
                </button>
              </div>

              <div className="relative">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar prueba..."
                  aria-label="Filtrar pruebas del benchmark"
                  className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg w-44 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Dense Results Table */}
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="max-h-96 overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2.5 px-3 font-semibold">Prueba</th>
                    <th className="py-2.5 px-3 font-semibold">Métrica / Resultado</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Tokens (Hist → SSOT)</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Ahorro</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Tiempo</th>
                    <th className="py-2.5 px-3 font-semibold text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRows.map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50/80">
                      <td className="py-2 px-3 align-top">
                        <div className="font-medium text-slate-900">{row.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {row.category} · {row.detail}
                        </div>
                        {row.breakPointNote && (
                          <div className="text-[11px] font-mono text-amber-800 mt-0.5">
                            Límite: {row.breakPointNote}
                          </div>
                        )}
                      </td>
                      <td className="py-2 px-3 align-top font-mono text-[11px] text-slate-700 whitespace-nowrap">
                        {row.metricLabel}
                      </td>
                      <td className="py-2 px-3 align-top font-mono text-[11px] text-slate-600 text-right tabular-nums whitespace-nowrap">
                        {row.historyTokens.toLocaleString('es-ES')} →{' '}
                        {row.handoffTokens.toLocaleString('es-ES')}
                      </td>
                      <td className="py-2 px-3 align-top font-mono text-[11px] font-medium text-emerald-700 text-right tabular-nums whitespace-nowrap">
                        {row.tokenSavingsPct.toFixed(1)}%
                      </td>
                      <td className="py-2 px-3 align-top font-mono text-[11px] text-slate-500 text-right tabular-nums whitespace-nowrap">
                        {row.durationMs.toFixed(1)} ms
                      </td>
                      <td className="py-2 px-3 align-top text-right whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 font-mono text-[11px] font-semibold ${
                            row.passed ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {row.passed ? (
                            <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" aria-hidden="true" />
                          )}
                          <span>{row.passed ? 'OK' : 'FALLO'}</span>
                        </span>
                      </td>
                    </tr>
                  ))}
                  {filteredRows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-xs text-slate-500">
                        No hay pruebas que coincidan con el filtro aplicado.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

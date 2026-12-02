import { useCallback, useEffect, useState } from 'react';
import { getIndicators, getSatisfactionIndicators, getTeamIndicators } from './api/client';
import type { IndicatorRow, SatisfactionIndicatorRow, TeamIndicatorRow } from './api/contracts';

type View = 'nps' | 'satisfaction' | 'teams';

export function ManagementIndicators({ previewMode, autoRefresh = true }: { previewMode: boolean; autoRefresh?: boolean }) {
  const [view, setView] = useState<View>('nps');
  if (previewMode) return <div className="dashboard-card empty-period"><strong>Prévia sem dados</strong><p>Entre com uma conta autorizada para consultar os indicadores.</p></div>;
  return <section className="management-list-section">
    <div className="indicator-tabs" role="tablist" aria-label="Tipo de indicador">
      <button type="button" role="tab" aria-selected={view === 'nps'} onClick={() => setView('nps')}>NPS por setor</button>
      <button type="button" role="tab" aria-selected={view === 'satisfaction'} onClick={() => setView('satisfaction')}>Satisfação</button>
      <button type="button" role="tab" aria-selected={view === 'teams'} onClick={() => setView('teams')}>NPS por equipe</button>
    </div>
    {view === 'nps' ? <NpsView autoRefresh={autoRefresh} /> : view === 'satisfaction' ? <SatisfactionView autoRefresh={autoRefresh} /> : <TeamView autoRefresh={autoRefresh} />}
  </section>;
}

function usePagedData<T>(load: (page: number) => Promise<{ data: T[]; pagination: { total: number; totalPages: number } }>, autoRefresh: boolean) {
  const [rows, setRows] = useState<T[]>([]);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setLoading(true); setError('');
    void load(page).then((result) => {
      if (!current) return;
      setRows(result.data); setTotal(result.pagination.total); setTotalPages(result.pagination.totalPages);
    }).catch((cause: unknown) => {
      if (current) setError(cause instanceof Error ? cause.message : 'Não foi possível carregar os indicadores.');
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [load, page, reload]);
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => setReload((value) => value + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh]);
  return { rows, page, setPage, total, totalPages, reload: () => setReload((value) => value + 1), loading, error };
}

function IndicatorStatus({ loading, error, total, page, totalPages, reload, setPage }: {
  loading: boolean; error: string; total: number; page: number; totalPages: number;
  reload: () => void; setPage: (page: number) => void;
}) {
  return <>
    {error && <p className="inline-notice" role="alert">{error}</p>}
    <div className="ombudsman-summary">{loading ? 'Carregando indicadores…' : `${total} grupo(s) visíveis · página ${page} de ${totalPages}`}<button type="button" className="secondary" disabled={loading} onClick={reload}>{loading ? 'Atualizando…' : 'Atualizar'}</button></div>
    {totalPages > 1 && <div className="management-pagination"><button type="button" disabled={loading || page <= 1} onClick={() => setPage(Math.max(1, page - 1))}>Anterior</button><span>Página {page} de {totalPages}</span><button type="button" disabled={loading || page >= totalPages} onClick={() => setPage(Math.min(totalPages, page + 1))}>Próxima</button></div>}
  </>;
}

function NpsView({ autoRefresh }: { autoRefresh: boolean }) {
  const load = useCallback((page: number) => getIndicators(page, 50), []);
  const { rows, page, setPage, total, totalPages, reload, loading, error } = usePagedData<IndicatorRow>(load, autoRefresh);
  const totals = rows.reduce((sum, row) => ({
    responses: sum.responses + Number(row.total_respostas),
    promoters: sum.promoters + Number(row.total_promotores),
    detractors: sum.detractors + Number(row.total_detratores),
  }), { responses: 0, promoters: 0, detractors: 0 });
  const nps = totals.responses ? Math.round(((totals.promoters - totals.detractors) / totals.responses) * 100) : null;
  return <>
    <div className="metric-grid"><Metric label="Respostas nesta página" value={totals.responses} note="Somente grupos com pelo menos três respostas" /><Metric label="NPS nesta página" value={nps ?? '—'} note="Promotores menos detratores" /><Metric label="Setores" value={new Set(rows.map((row) => row.setor_id)).size} note="Com grupos visíveis" /></div>
    <IndicatorStatus {...{ loading, error, total, page, totalPages, reload, setPage }} />
    <DataBars title="NPS por setor, turno e dia (grupos desta página)" maximum={200} rows={rows.map((row) => ({ label: row.setor + ' · ' + (row.turno ?? 'Sem turno') + ' · ' + row.data_resposta, value: Number(row.nps) + 100, display: row.nps + ' NPS' }))} />
    <div className="ombudsman-table-wrap"><table className="ombudsman-table"><thead><tr><th>Data</th><th>Setor</th><th>Turno</th><th>Respostas</th><th>Promotores</th><th>Neutros</th><th>Detratores</th><th>NPS</th></tr></thead><tbody>
      {rows.map((row, index) => <tr key={`${row.setor_id}-${row.data_resposta}-${row.turno_id ?? 'sem-turno'}-${index}`}><td>{row.data_resposta}</td><td>{row.setor}</td><td>{row.turno ?? 'Sem turno'}</td><td>{row.total_respostas}</td><td>{row.total_promotores}</td><td>{row.total_neutros}</td><td>{row.total_detratores}</td><td>{row.nps}</td></tr>)}
      {!rows.length && !loading && <EmptyRow columns={8} error={error} />}
    </tbody></table></div>
  </>;
}

function SatisfactionView({ autoRefresh }: { autoRefresh: boolean }) {
  const load = useCallback((page: number) => getSatisfactionIndicators(page, 50), []);
  const { rows, page, setPage, total, totalPages, reload, loading, error } = usePagedData<SatisfactionIndicatorRow>(load, autoRefresh);
  const evaluations = rows.reduce((sum, row) => sum + Number(row.total_avaliacoes_satisfacao), 0);
  const weighted = rows.reduce((sum, row) => sum + Number(row.media_satisfacao) * Number(row.total_avaliacoes_satisfacao), 0);
  const average = evaluations ? (weighted / evaluations).toFixed(2) : '—';
  return <>
    <div className="metric-grid"><Metric label="Média de satisfação" value={average} note="Escala setorial configurada no banco" /><Metric label="Respostas" value={rows.reduce((sum, row) => sum + Number(row.total_respostas), 0)} note="Nos grupos desta página" /><Metric label="Avaliações" value={evaluations} note="Mínimo de três respostas por grupo" /></div>
    <IndicatorStatus {...{ loading, error, total, page, totalPages, reload, setPage }} />
    <DataBars title="Média de satisfação por setor e turno (grupos desta página)" maximum={5} rows={rows.map((row) => ({ label: row.setor + ' · ' + (row.turno ?? 'Sem turno') + ' · ' + row.data_resposta, value: Number(row.media_satisfacao), display: row.media_satisfacao + ' de 5' }))} />
    <div className="ombudsman-table-wrap"><table className="ombudsman-table"><thead><tr><th>Data</th><th>Setor</th><th>Turno</th><th>Respostas</th><th>Avaliações</th><th>Média (1–5)</th></tr></thead><tbody>
      {rows.map((row, index) => <tr key={`${row.setor_id}-${row.data_resposta}-${row.turno_id ?? 'sem-turno'}-${index}`}><td>{row.data_resposta}</td><td>{row.setor}</td><td>{row.turno ?? 'Sem turno'}</td><td>{row.total_respostas}</td><td>{row.total_avaliacoes_satisfacao}</td><td>{row.media_satisfacao}</td></tr>)}
      {!rows.length && !loading && <EmptyRow columns={6} error={error} />}
    </tbody></table></div>
  </>;
}

function TeamView({ autoRefresh }: { autoRefresh: boolean }) {
  const load = useCallback((page: number) => getTeamIndicators(page, 50), []);
  const { rows, page, setPage, total, totalPages, reload, loading, error } = usePagedData<TeamIndicatorRow>(load, autoRefresh);
  const totals = rows.reduce((sum, row) => ({
    responses: sum.responses + Number(row.total_respostas),
    promoters: sum.promoters + Number(row.total_promotores),
    detractors: sum.detractors + Number(row.total_detratores),
  }), { responses: 0, promoters: 0, detractors: 0 });
  const nps = totals.responses ? Math.round(((totals.promoters - totals.detractors) / totals.responses) * 100) : '—';
  return <>
    <div className="metric-grid"><Metric label="Respostas associadas" value={totals.responses} note="Somente escalas/equipes associadas" /><Metric label="NPS por equipe" value={nps} note="Agregado da página" /><Metric label="Equipes" value={new Set(rows.map((row) => row.equipe_id)).size} note="Grupos com pelo menos três respostas" /></div>
    <p className="muted">O painel exibe resultados agregados; não identifica respostas ou pacientes.</p>
    <IndicatorStatus {...{ loading, error, total, page, totalPages, reload, setPage }} />
    <DataBars title="NPS por equipe (grupos desta página)" maximum={200} rows={rows.map((row) => ({ label: row.equipe + ' · ' + row.setor + ' · ' + row.data_resposta, value: Number(row.nps) + 100, display: row.nps + ' NPS' }))} />
    <div className="ombudsman-table-wrap"><table className="ombudsman-table"><thead><tr><th>Data</th><th>Setor</th><th>Equipe</th><th>Turno</th><th>Respostas</th><th>Promotores</th><th>Neutros</th><th>Detratores</th><th>NPS</th></tr></thead><tbody>
      {rows.map((row, index) => <tr key={`${row.equipe_id}-${row.data_resposta}-${row.turno_id ?? 'sem-turno'}-${index}`}><td>{row.data_resposta}</td><td>{row.setor}</td><td>{row.equipe}</td><td>{row.turno ?? 'Sem turno'}</td><td>{row.total_respostas}</td><td>{row.total_promotores}</td><td>{row.total_neutros}</td><td>{row.total_detratores}</td><td>{row.nps}</td></tr>)}
      {!rows.length && !loading && <EmptyRow columns={9} error={error} />}
    </tbody></table></div>
  </>;
}

function DataBars({ title, rows, maximum }: { title: string; rows: Array<{ label: string; value: number; display: string }>; maximum: number }) {
  return <section className="dashboard-card chart-card" aria-label={title}>
    <h3>{title}</h3>
    {maximum === 200 && <p className="muted">Escala do NPS: -100 a 100.</p>}
    {rows.length ? <div className="data-bars">{rows.slice(0, 10).map((row, index) => <div className="data-bar-row" key={row.label + '-' + index}>
      <div><span>{row.label}</span><strong>{row.display}</strong></div>
      <progress max={maximum} value={Math.min(maximum, Math.max(0, row.value))} aria-label={row.label + ': ' + row.display} />
    </div>)}</div> : <p className="muted">Sem dados nesta página para desenhar o gráfico.</p>}
    {rows.length > 10 && <p className="muted">O gráfico mostra os 10 primeiros grupos desta página; a tabela abaixo mostra a lista completa.</p>}
  </section>;
}

function EmptyRow({ columns, error }: { columns: number; error: string }) {
  return <tr><td colSpan={columns}><div className="ombudsman-empty"><strong>{error ? 'Indicadores indisponíveis' : 'Nenhum grupo elegível'}</strong><p>{error ? 'Confira se a migration e as permissões do banco estão preparadas.' : 'Os grupos são ocultados até atingirem três respostas.'}</p></div></td></tr>;
}

function Metric({ label, value, note }: { label: string; value: string | number; note: string }) {
  return <article className="dashboard-card metric-card"><div className="metric-top"><span>{label}</span></div><strong>{value}</strong><small>{note}</small></article>;
}

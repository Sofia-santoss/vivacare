import { useCallback, useEffect, useMemo, useState } from 'react';
import { ApiClientError, getIndicators, getOmbudsmanIndicators, getSatisfactionIndicators, getTeamIndicators } from './api/client';
import type { IndicatorRow, SatisfactionIndicatorRow, TeamIndicatorRow } from './api/contracts';
import { RefreshButton } from './components/RefreshButton';

type Props = { onExit: () => void; previewMode?: boolean; autoRefresh?: boolean };
type Sector = { id: string; name: string; answers: number; promoters: number; detractors: number };
type Team = Sector;

async function allPages<T>(load: (page: number, pageSize: number) => Promise<{ data: T[]; pagination: { totalPages: number } }>, signal?: AbortSignal): Promise<T[]> {
  const first = await load(1, 100);
  const rows = [...first.data];
  for (let page = 2; page <= first.pagination.totalPages; page += 1) {
    if (signal?.aborted) return [];
    rows.push(...(await load(page, 100)).data);
  }
  return rows;
}

function todayInSaoPaulo() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function ConnectedTvWall({ onExit, previewMode = false, autoRefresh = true }: Props) {
  const [rows, setRows] = useState<IndicatorRow[]>([]);
  const [satisfactionRows, setSatisfactionRows] = useState<SatisfactionIndicatorRow[]>([]);
  const [teamRows, setTeamRows] = useState<TeamIndicatorRow[]>([]);
  const [openManifestations, setOpenManifestations] = useState<number | null>(null);
  const [manifestationsSuppressed, setManifestationsSuppressed] = useState(false);
  const [loading, setLoading] = useState(!previewMode);
  const [error, setError] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const load = useCallback(async (signal?: AbortSignal) => {
    if (previewMode) return;
    setLoading(true);
    setError('');
    const results = await Promise.allSettled([
      allPages(getIndicators, signal),
      allPages(getSatisfactionIndicators, signal),
      allPages(getTeamIndicators, signal),
      getOmbudsmanIndicators(),
    ]);
    if (signal?.aborted) return;
    const failures: string[] = [];
    const [npsResult, satisfactionResult, teamResult, ombudsmanResult] = results;
    if (npsResult.status === 'fulfilled') setRows(npsResult.value);
    else failures.push(npsResult.reason instanceof ApiClientError && npsResult.reason.status === 401
      ? 'Entre no painel com uma conta autorizada para carregar os indicadores.'
      : npsResult.reason instanceof Error ? npsResult.reason.message : 'NPS indisponível.');
    if (satisfactionResult.status === 'fulfilled') setSatisfactionRows(satisfactionResult.value);
    else failures.push('Satisfação indisponível; confira a migration e as permissões do banco.');
    if (teamResult.status === 'fulfilled') setTeamRows(teamResult.value);
    else failures.push('NPS por equipe indisponível; confira a migration e as escalas associadas.');
    if (ombudsmanResult.status === 'fulfilled') {
      setOpenManifestations(ombudsmanResult.value.openManifestations);
      setManifestationsSuppressed(ombudsmanResult.value.suppressed);
    } else failures.push('Total agregado da Ouvidoria indisponível.');
    setError(failures.join(' '));
    setUpdatedAt(new Date());
    setLoading(false);
  }, [previewMode]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const timer = previewMode || !autoRefresh ? undefined : window.setInterval(() => void load(), 60_000);
    return () => { controller.abort(); if (timer !== undefined) window.clearInterval(timer); };
  }, [load, previewMode, autoRefresh]);

  const totals = useMemo(() => rows.reduce((sum, row) => ({
    answers: sum.answers + Number(row.total_respostas),
    promoters: sum.promoters + Number(row.total_promotores),
    neutrals: sum.neutrals + Number(row.total_neutros),
    detractors: sum.detractors + Number(row.total_detratores),
  }), { answers: 0, promoters: 0, neutrals: 0, detractors: 0 }), [rows]);
  const nps = totals.answers ? Math.round(((totals.promoters - totals.detractors) / totals.answers) * 10000) / 100 : null;
  const today = rows.filter((row) => row.data_resposta === todayInSaoPaulo()).reduce((sum, row) => sum + Number(row.total_respostas), 0);
  const satisfactionEvaluations = satisfactionRows.reduce((sum, row) => sum + Number(row.total_avaliacoes_satisfacao), 0);
  const satisfactionWeighted = satisfactionRows.reduce((sum, row) => sum + Number(row.media_satisfacao) * Number(row.total_avaliacoes_satisfacao), 0);
  const satisfactionAverage = satisfactionEvaluations ? (satisfactionWeighted / satisfactionEvaluations).toFixed(2) : '—';
  const sectors = [...rows.reduce((map, row) => {
    const item = map.get(row.setor_id) ?? { id: row.setor_id, name: row.setor, answers: 0, promoters: 0, detractors: 0 };
    item.answers += Number(row.total_respostas);
    item.promoters += Number(row.total_promotores);
    item.detractors += Number(row.total_detratores);
    map.set(row.setor_id, item);
    return map;
  }, new Map<string, Sector>()).values()].sort((a, b) => sectorNps(b) - sectorNps(a));
  const teams = [...teamRows.reduce((map, row) => {
    const item = map.get(row.equipe_id) ?? { id: row.equipe_id, name: row.equipe, answers: 0, promoters: 0, detractors: 0 };
    item.answers += Number(row.total_respostas);
    item.promoters += Number(row.total_promotores);
    item.detractors += Number(row.total_detratores);
    map.set(row.equipe_id, item);
    return map;
  }, new Map<string, Team>()).values()].sort((a, b) => sectorNps(b) - sectorNps(a));

  return <main className="tvwall">
    <header className="tvwall-header">
      <div className="tvwall-brand"><span className="brand-mark" aria-hidden="true"><i /><i /><i /></span><span>FHDOD</span><h1>VivaCare <span>— Experiência do Paciente</span></h1></div>
      <div className="tvwall-controls"><span className="tvwall-live"><i />{previewMode ? 'Prévia sem dados' : loading ? 'Carregando API…' : error ? 'Dados parciais' : autoRefresh ? 'Atualiza a cada minuto' : 'Atualização automática pausada'}</span>{!previewMode && <RefreshButton onClick={() => void load()} loading={loading} /> }<button onClick={onExit}>Sair da TV Wall</button></div>
    </header>
    {error && <p role="alert" className="tvwall-error">{error}</p>}
    {previewMode && <p role="status" className="tvwall-error">A prévia não consulta dados reais. Entre com uma conta autorizada para ver a TV Wall conectada.</p>}
    <section className="tvwall-metrics" aria-label="Indicadores principais">
      <Metric label="NPS agregado" icon="♡" value={nps === null ? '—' : String(nps)} note={`${totals.answers} respostas nos grupos disponíveis`} />
      <Metric label="Satisfação" icon="◷" value={satisfactionAverage} note={`${satisfactionEvaluations} avaliações nos grupos disponíveis · escala 1–5`} />
      <Metric label="Respostas hoje" icon="▣" value={String(today)} note="Data local de São Paulo · em grupos visíveis" />
      <Metric label="Chamados abertos" icon="♧" value={openManifestations === null ? '—' : String(openManifestations)} note={manifestationsSuppressed ? 'Menos de três; valor suprimido por privacidade' : 'Total agregado do hospital'} />
    </section>
    <section className="tvwall-charts">
      <article className="tvwall-card tvwall-chart"><header><strong>Distribuição das respostas</strong><small>Grupos com pelo menos três respostas</small></header><div className="tvwall-sector-empty">
        <Distribution label="Promotores" count={totals.promoters} total={totals.answers} tone="positive" />
        <Distribution label="Neutros" count={totals.neutrals} total={totals.answers} tone="neutral" />
        <Distribution label="Detratores" count={totals.detractors} total={totals.answers} tone="negative" />
      </div></article>
      <article className="tvwall-card tvwall-chart"><header><strong>NPS por setor</strong><small>Agregado dos dados retornados pela API</small></header><div className="tvwall-sector-empty">{sectors.length
        ? sectors.slice(0, 8).map((sector) => <div key={sector.id}><span>{sector.name}</span><b>{sectorNps(sector)}</b></div>)
        : <p>{loading ? 'Carregando…' : 'Sem agrupamentos disponíveis.'}</p>}</div></article>
      <article className="tvwall-card tvwall-chart"><header><strong>NPS por equipe</strong><small>Grupos associados com pelo menos três respostas</small></header><div className="tvwall-sector-empty">{teams.length
        ? teams.slice(0, 8).map((team) => <div key={team.id}><span>{team.name}</span><b>{sectorNps(team)}</b></div>)
        : <p>{loading ? 'Carregando…' : 'Sem grupos de equipe elegíveis.'}</p>}</div></article>
    </section>
    <footer className="tvwall-footer">Painel agregado e anonimizado · Nenhum dado pessoal exibido{updatedAt ? ` · Atualizado às ${updatedAt.toLocaleTimeString('pt-BR')}` : ''}</footer>
  </main>;
}

function sectorNps(sector: Sector) {
  return sector.answers ? Math.round(((sector.promoters - sector.detractors) / sector.answers) * 10000) / 100 : 0;
}

function Metric({ label, icon, value, note }: { label: string; icon: string; value: string; note: string }) {
  return <article className="tvwall-card tvwall-metric"><div><span>{label}</span><b>{icon}</b></div><strong>{value}</strong><small>{note}</small></article>;
}

function Distribution({ label, count, total, tone }: { label: string; count: number; total: number; tone: 'positive' | 'neutral' | 'negative' }) {
  const percent = total ? Math.round((count / total) * 100) : 0;
  return <div className={`tvwall-distribution-line ${tone}`}><span>{label}</span><b>{count}</b><div aria-label={`${percent}%`}><i style={{ width: `${percent}%` }} /></div><small>{percent}%</small></div>;
}

import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ApiClientError, cancelManagementSchedule, getManagementRecords, updateManagementStatus } from '../api/client';
import type { ManagementListResult, ManagementResource } from '../api/contracts';
import { Button } from './Button';
import { PaginationControls } from './PaginationControls';
import { RefreshButton } from './RefreshButton';
import { ManagementRecordDialog } from './ManagementRecordDialog';

type ManagementSection = 'Setores' | 'Equipes' | 'Turnos' | 'Escalas' | 'Usuários' | 'Pesquisas' | 'Perguntas';

const resourceBySection: Record<ManagementSection, ManagementResource> = {
  Setores: 'setores', Equipes: 'equipes', Turnos: 'turnos', Escalas: 'escalas', Usuários: 'usuarios',
  Pesquisas: 'pesquisas', Perguntas: 'perguntas',
};

const columnsBySection: Record<ManagementSection, Array<{ label: string; path: string }>> = {
  Setores: [{ label: 'Nome', path: 'nome' }, { label: 'Descrição', path: 'descricao' }, { label: 'Status', path: 'ativo' }],
  Equipes: [{ label: 'Equipe', path: 'nome' }, { label: 'Setor', path: 'setorNome' }, { label: 'Descrição', path: 'descricao' }, { label: 'Status', path: 'ativa' }],
  Turnos: [{ label: 'Turno', path: 'nome' }, { label: 'Início', path: 'horaInicio' }, { label: 'Fim', path: 'horaFim' }, { label: 'Status', path: 'ativo' }],
  Escalas: [{ label: 'Data', path: 'data' }, { label: 'Setor', path: 'setorNome' }, { label: 'Equipe', path: 'equipeNome' }, { label: 'Turno', path: 'turnoNome' }, { label: 'Status', path: 'status' }],
  Usuários: [{ label: 'Nome', path: 'nome' }, { label: 'E-mail', path: 'email' }, { label: 'Perfil', path: 'perfil.nome' }, { label: 'Convite', path: 'convite' }, { label: 'Status', path: 'ativo' }],
  Pesquisas: [{ label: 'Título', path: 'titulo' }, { label: 'Setor', path: 'setor' }, { label: 'Código público', path: 'codigo_publico' }, { label: 'Status', path: 'ativa' }],
  Perguntas: [{ label: 'Pergunta', path: 'texto' }, { label: 'Versão', path: 'versao' }, { label: 'Alternativas', path: 'opcoes' }, { label: 'Pesquisa', path: 'pesquisa_titulo' }, { label: 'Setor', path: 'setor' }, { label: 'Etapa', path: 'etapa' }, { label: 'Tipo', path: 'tipo_resposta' }, { label: 'Ordem', path: 'ordem' }, { label: 'Status', path: 'ativa' }],
};

function valueAt(record: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((value, key) => (
    value && typeof value === 'object' ? (value as Record<string, unknown>)[key] : undefined
  ), record);
}

function displayValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Ativo' : 'Inativo';
  if (Array.isArray(value)) return value.join(', ') || '—';
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    const date = new Date(value);
    return Number.isNaN(date.valueOf()) ? value : date.toLocaleDateString('pt-BR');
  }
  return String(value);
}

export function ManagementApiList({ section, readOnly = false }: { section: ManagementSection; readOnly?: boolean }) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<ManagementListResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [editingRecord, setEditingRecord] = useState<Record<string, unknown> | null>(null);
  const [actionError, setActionError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');
  const [savingId, setSavingId] = useState('');
  const [copiedSurveyId, setCopiedSurveyId] = useState('');
  const [shareDialog, setShareDialog] = useState<{ title: string; url: string; qr: string } | null>(null);
  const refreshAfterSave = useRef(false);

  const load = useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setError('');
    try {
      const response = await getManagementRecords(resourceBySection[section], page, 25);
      if (!signal.aborted) {
        setResult(response);
        refreshAfterSave.current = false;
      }
    } catch (requestError) {
      if (signal.aborted) return;
      let message: string;
      if (requestError instanceof ApiClientError && requestError.status === 403) {
        message = 'Seu perfil não tem permissão para consultar estes registros.';
      } else if (requestError instanceof ApiClientError && requestError.status === 401) {
        message = 'Sua sessão expirou. Saia do painel e entre novamente.';
      } else {
        message = requestError instanceof Error ? requestError.message : 'Não foi possível carregar os registros.';
      }
      setError(refreshAfterSave.current ? `Cadastro concluído, mas a lista não foi atualizada: ${message}` : message);
      if (!refreshAfterSave.current) setResult(null);
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [page, reloadKey, section]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const total = result?.pagination.total ?? 0;
  const totalPages = result?.pagination.totalPages ?? 1;
  const columns = columnsBySection[section];
  const resource = resourceBySection[section];
  const tableColumns = section === 'Pesquisas'
    ? [...columns, { label: 'Link do paciente', path: '__publicLink' }]
    : columns;

  const copySurveyLink = async (record: Record<string, unknown>) => {
    const code = String(record.codigo_publico ?? '');
    if (!code || !record.ativa) return;
    const url = new URL(`/pesquisa/${encodeURIComponent(code)}`, window.location.origin).toString();
    try {
      await navigator.clipboard.writeText(url);
      setCopiedSurveyId(String(record.id ?? code));
      setSuccessNotice('Link do paciente copiado. Compartilhe somente para receber respostas desta pesquisa.');
    } catch {
      setActionError('Não foi possível copiar o link automaticamente. Abra a pesquisa e copie o endereço do navegador.');
    }
  };

  const showSurveyQr = async (record: Record<string, unknown>) => {
    const code = String(record.codigo_publico ?? '');
    if (!code || !record.ativa) return;
    const url = new URL(`/pesquisa/${encodeURIComponent(code)}`, window.location.origin).toString();
    try {
      const qr = await QRCode.toDataURL(url, { errorCorrectionLevel: 'M', margin: 2, width: 360 });
      setShareDialog({ title: String(record.titulo ?? 'Pesquisa VivaCare'), url, qr });
    } catch {
      setActionError('Não foi possível gerar o QR Code desta pesquisa.');
    }
  };

  const changeRecordStatus = async (record: Record<string, unknown>) => {
    const id = String(record.id ?? '');
    if (!id || savingId) return;
    const isSchedule = section === 'Escalas';
    if (isSchedule && !window.confirm('Cancelar esta escala?')) return;
    setSavingId(id);
    setActionError('');
    try {
      if (isSchedule) await cancelManagementSchedule(id);
      else {
        const activeField = section === 'Equipes' || section === 'Pesquisas' || section === 'Perguntas' ? 'ativa' : 'ativo';
        const active = Boolean(record[activeField]);
        await updateManagementStatus(resource, id, !active);
      }
      setReloadKey((value) => value + 1);
    } catch (requestError) {
      setActionError(requestError instanceof Error ? requestError.message : 'Não foi possível atualizar o registro.');
    } finally {
      setSavingId('');
    }
  };

  return <section className={readOnly ? 'management-list-section read-only' : 'management-list-section'}>
    <div className="list-heading"><div><h2>{section}</h2><p>{readOnly ? 'Pesquisas dos setores associados à sua conta.' : 'Registros carregados da API do VivaCare.'}</p></div>
      <div className="dashboard-actions">{!readOnly && <Button className="list-create-button" onClick={() => setCreating(true)}>＋ {section === 'Usuários' ? 'Convidar usuário' : 'Novo cadastro'}</Button>}<RefreshButton className="list-refresh-button" onClick={() => setReloadKey((value) => value + 1)} loading={loading} /></div>
    </div>
    {(error || actionError) && <p className="inline-notice" role="alert">{error || actionError}</p>}
    {successNotice && <p className="inline-notice" role="status">{successNotice}</p>}
    {loading ? <div className="dashboard-card management-empty" role="status"><strong>Carregando {section.toLowerCase()}...</strong></div>
      : result && result.data.length > 0 ? <>
        <p className="draft-label">{total} registro{total === 1 ? '' : 's'} no total</p>
        <div className="dashboard-card management-records-wrap"><table className="management-records"><thead><tr>{tableColumns.map((column) => <th key={column.path}>{column.label}</th>)}<th>Ação</th></tr></thead>
          <tbody>{result.data.map((record, index) => {
            const activeField = section === 'Equipes' || section === 'Pesquisas' || section === 'Perguntas' ? 'ativa' : 'ativo';
            const active = Boolean(record[activeField]);
            const cancelled = section === 'Escalas' && record.status === 'CANCELADA';
            return <tr key={String(record.id ?? index)}>{columns.map((column) => <td key={column.path}>{displayValue(valueAt(record, column.path))}</td>)}{section === 'Pesquisas' && <td>{active
              ? <><a className="row-action" href={`/pesquisa/${encodeURIComponent(String(record.codigo_publico ?? ''))}`} target="_blank" rel="noreferrer">Abrir</a>{' '}<button type="button" className="row-action" onClick={() => void copySurveyLink(record)}>{copiedSurveyId === String(record.id ?? record.codigo_publico) ? 'Copiar novamente' : 'Copiar link'}</button>{' '}<button type="button" className="row-action" onClick={() => void showSurveyQr(record)}>QR Code</button></>
              : <span className="muted">Ative para liberar o link</span>}</td>}<td><button type="button" className="row-action" onClick={() => setEditingRecord(record)}>Editar</button>{' '}<button type="button" className="row-action" disabled={cancelled || savingId === String(record.id)} onClick={() => void changeRecordStatus(record)}>{savingId === String(record.id) ? 'Salvando...' : section === 'Escalas' ? 'Cancelar escala' : active ? 'Desativar' : 'Ativar'}</button></td></tr>;
          })}</tbody>
        </table></div>
        <PaginationControls page={page} totalPages={totalPages} onPageChange={setPage} disabled={loading} />
      </> : !error && <div className="dashboard-card management-empty"><strong>Nenhum registro encontrado</strong><p>A API não retornou registros para esta consulta.</p></div>}
    {creating && <ManagementRecordDialog section={section} onClose={() => setCreating(false)} onCreated={(notice) => { setCreating(false); refreshAfterSave.current = true; setSuccessNotice(notice ?? (section === 'Usuários' ? 'Usuário criado e convite enviado.' : section === 'Escalas' ? 'Escala salva com sucesso.' : 'Cadastro salvo na API.')); setPage(1); setReloadKey((value) => value + 1); }} />}
    {editingRecord && <ManagementRecordDialog section={section} record={editingRecord} onClose={() => setEditingRecord(null)} onCreated={() => { setEditingRecord(null); setSuccessNotice('Alterações salvas na API.'); setReloadKey((value) => value + 1); }} />}
    {shareDialog && <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShareDialog(null); }}><section className="dashboard-card form-dialog" role="dialog" aria-modal="true" aria-labelledby="survey-share-title"><div className="dialog-heading"><div><div className="eyebrow">LINK PÚBLICO DA PESQUISA</div><h2 id="survey-share-title">{shareDialog.title}</h2></div><button type="button" aria-label="Fechar" onClick={() => setShareDialog(null)}>×</button></div><img className="survey-qr-code" src={shareDialog.qr} alt={`QR Code para abrir ${shareDialog.title}`} /><label className="field-label" htmlFor="survey-public-link">Link para pacientes</label><input id="survey-public-link" readOnly value={shareDialog.url} onFocus={(event) => event.currentTarget.select()} /><div className="dialog-actions"><button type="button" className="secondary" onClick={() => void navigator.clipboard.writeText(shareDialog.url).then(() => setSuccessNotice('Link do paciente copiado.')).catch(() => setActionError('Não foi possível copiar o link automaticamente.'))}>Copiar link</button><a className="primary" href={shareDialog.qr} download="vivacare-pesquisa-qr.png">Baixar QR Code</a><Button variante="secundario" onClick={() => setShareDialog(null)}>Fechar</Button></div></section></div>}
  </section>;
}

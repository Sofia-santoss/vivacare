
import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { createManagementRecord, getManagementProfiles, getManagementRecords, getQuestionSurveyOptions, updateManagementRecord, updateManagementUserProfile } from '../api/client';
import type { ManagementProfile, ManagementResource } from '../api/contracts';
import { Button } from './Button';
import { createOrConfirmSchedule } from '../domain/managementSchedule.js';

export type ManagementSection = 'Setores' | 'Equipes' | 'Turnos' | 'Escalas' | 'Usuários' | 'Pesquisas' | 'Perguntas';

const resourceBySection: Record<ManagementSection, ManagementResource> = {
  Setores: 'setores', Equipes: 'equipes', Turnos: 'turnos', Escalas: 'escalas', Usuários: 'usuarios',
  Pesquisas: 'pesquisas', Perguntas: 'perguntas',
};
const singularBySection: Record<ManagementSection, string> = {
  Setores: 'setor', Equipes: 'equipe', Turnos: 'turno', Escalas: 'escala', Usuários: 'usuário',
  Pesquisas: 'pesquisa', Perguntas: 'pergunta',
};

type Option = { id: string; nome: string };
type TeamOption = Option & { setorId: string };
type Props = { section: ManagementSection; onClose: () => void; onCreated: (notice?: string) => void; record?: Record<string, unknown> };

export function ManagementRecordDialog({ section, onClose, onCreated, record }: Props) {
  const currentProfile = record?.perfil as { id?: string; code?: string } | undefined;
  const [sectors, setSectors] = useState<Option[]>([]);
  const [teams, setTeams] = useState<TeamOption[]>([]);
  const [shifts, setShifts] = useState<Option[]>([]);
  const [profiles, setProfiles] = useState<ManagementProfile[]>([]);
  const [surveys, setSurveys] = useState<Option[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitInFlight = useRef(false);
  const [error, setError] = useState('');
  const [questionType, setQuestionType] = useState(String(record?.tipo_resposta ?? 'TEXTO'));
  const [noteMinimum, setNoteMinimum] = useState(String(record?.nota_minima ?? 1));
  const [noteMaximum, setNoteMaximum] = useState(String(record?.nota_maxima ?? 5));
  const [selectedProfileId, setSelectedProfileId] = useState(String(currentProfile?.id ?? ''));
  const [selectedSectorIds, setSelectedSectorIds] = useState<string[]>(Array.isArray(record?.setorIds) ? record.setorIds.map(String) : []);
  const selectedProfileCode = profiles.find((profile) => profile.id === selectedProfileId)?.code ?? currentProfile?.code ?? '';

  const [selectedSectorId, setSelectedSectorId] = useState(
    String(record?.setorId ?? record?.setor_id ?? ''),
  );
  const [selectedTeamId, setSelectedTeamId] = useState(
    String(record?.equipeId ?? record?.equipe_id ?? ''),
  );

  useEffect(() => {
    let active = true;
    const loadOptions = async () => {
      const needsSectors = section === 'Equipes' || section === 'Escalas' || resourceBySection[section] === 'usuarios';
      const needsTeams = section === 'Escalas';
      const needsShifts = section === 'Escalas';
      const needsSurveyOptions = section === 'Perguntas';
      setLoadingOptions(needsSectors || section === 'Usuários' || section === 'Pesquisas' || needsSurveyOptions);
      try {
        const [sectorResult, teamResult, shiftResult, profileResult, surveyResult] = await Promise.all([
          needsSectors || section === 'Pesquisas' ? getManagementRecords('setores', 1, 100) : Promise.resolve(null),
          needsTeams ? getManagementRecords('equipes', 1, 100) : Promise.resolve(null),
          needsShifts ? getManagementRecords('turnos', 1, 100) : Promise.resolve(null),
          section === 'Usuários' ? getManagementProfiles() : Promise.resolve(null),
          needsSurveyOptions ? getQuestionSurveyOptions() : Promise.resolve(null),
        ]);
        if (!active) return;
        setSectors((sectorResult?.data ?? []).filter((item) => item.ativo !== false).map((item) => ({ id: String(item.id), nome: String(item.nome) })));
        setTeams(
          (teamResult?.data ?? [])
            .filter((item) => item.ativa !== false)
            .map((item) => ({
              id: String(item.id),
              nome: String(item.nome),
              setorId: String(item.setorId ?? item.setor_id ?? ''),
            })),
        );
        setShifts((shiftResult?.data ?? []).filter((item) => item.ativo !== false).map((item) => ({ id: String(item.id), nome: String(item.nome) })));
        setProfiles(profileResult ?? []);
        setSurveys((surveyResult ?? []).map((item) => ({ id: item.id, nome: item.nome })));
      } catch (requestError) {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Não foi possível carregar as opções.');
      } finally {
        if (active) setLoadingOptions(false);
      }
    };
    void loadOptions();
    return () => { active = false; };
  }, [section]);

  const filteredTeams = teams.filter(
    (team) => team.setorId === selectedSectorId,
  );

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitInFlight.current) return;
    submitInFlight.current = true;
    const values = new FormData(event.currentTarget);
    const text = (key: string) => String(values.get(key) ?? '').trim();

    if (section === 'Escalas') {
      const team = teams.find((item) => item.id === text('equipeId'));
      if (!team || team.setorId !== text('setorId')) {
        setError('Selecione uma equipe pertencente ao setor escolhido.');
        submitInFlight.current = false;
        return;
      }
    }

    let payload: Record<string, unknown>;
    if (section === 'Setores') payload = { nome: text('nome'), descricao: text('descricao') || null };
    else if (section === 'Equipes') payload = { setorId: text('setorId'), nome: text('nome'), descricao: text('descricao') || null };
    else if (section === 'Turnos') payload = { nome: text('nome'), horaInicio: text('horaInicio'), horaFim: text('horaFim') };
    else if (section === 'Escalas') payload = { setorId: text('setorId'), equipeId: text('equipeId'), turnoId: text('turnoId'), data: text('data'), observacoes: text('observacoes') || null };
    else if (section === 'Pesquisas') payload = { setorId: text('setorId'), titulo: text('titulo'), descricao: text('descricao') || null };
    else if (section === 'Perguntas') payload = { pesquisaId: text('pesquisaId'), texto: text('texto'), etapa: text('etapa'), tipoResposta: text('tipoResposta'), obrigatoria: values.get('obrigatoria') === 'on', ordem: Number(text('ordem')), opcoes: questionType === 'OPCAO' ? text('opcoes').split('\n').map((option) => option.trim()).filter(Boolean) : [], finalidadeNota: questionType === 'NOTA' ? 'SATISFACAO_SETORIAL' : null, notaMinima: questionType === 'NOTA' ? Number(text('notaMinima')) : null, notaMaxima: questionType === 'NOTA' ? Number(text('notaMaxima')) : null };
    else payload = record
      ? { nome: text('nome'), email: text('email') }
      : { nome: text('nome'), email: text('email'), perfilId: text('perfilId'), setorIds: values.getAll('setorIds').map(String) };

    setBusy(true);
    setError('');
    try {
      let createdNotice: string | undefined;
      if (record) {
        await updateManagementRecord(resourceBySection[section], String(record.id), payload);
        if (section === 'Usuários' && text('perfilId') && text('perfilId') !== String((record.perfil as { id?: string } | undefined)?.id ?? '')) {
          await updateManagementUserProfile(String(record.id), text('perfilId'), values.getAll('setorIds').map(String));
        }
        if (resourceBySection[section] === 'usuarios' && text('perfilId') === String(currentProfile?.id ?? '')) {
          await updateManagementUserProfile(String(record.id), text('perfilId'), values.getAll('setorIds').map(String));
        }
      } else if (section === 'Escalas') {
        const expected = { setorId: text('setorId'), equipeId: text('equipeId'), turnoId: text('turnoId'), data: text('data') };
        const outcome = await createOrConfirmSchedule(
          () => createManagementRecord('escalas', payload),
          async () => (await getManagementRecords('escalas', 1, 1, expected)).data as Array<Record<string, unknown> & typeof expected>,
          expected,
        );
        if (outcome === 'already-exists') createdNotice = 'Esta escala já estava cadastrada; confirmei o registro e atualizei a lista sem duplicá-lo.';
      } else await createManagementRecord(resourceBySection[section], payload);
      onCreated(createdNotice);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível salvar o cadastro.');
    } finally {
      setBusy(false);
      submitInFlight.current = false;
    }
  };

  const selectField = (label: string, name: string, options: Option[], defaultValue?: unknown) => (
    <label className="field-label">{label}<select name={name} required defaultValue={String(defaultValue ?? record?.[name] ?? '')}><option value="" disabled>Selecione</option>{options.map((option) => <option key={option.id} value={option.id}>{option.nome}</option>)}</select></label>
  );

  return <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <section className="dashboard-card form-dialog" role="dialog" aria-modal="true" aria-labelledby="api-create-title">
      <div className="dialog-heading"><div><div className="eyebrow">{record ? 'EDITAR REGISTRO' : 'NOVO CADASTRO'}</div><h2 id="api-create-title">{record ? `Editar ${singularBySection[section]}` : section === 'Usuários' ? 'Convidar usuário' : `Cadastrar ${singularBySection[section]}`}</h2></div><button type="button" aria-label="Fechar" onClick={onClose} disabled={busy}>×</button></div>
      {loadingOptions && <p role="status">Carregando opções...</p>}
      {error && <p className="error-message" role="alert">{error}</p>}
      <form onSubmit={(event) => void submit(event)}>
        {section === 'Setores' && <>
          <label className="field-label">Nome do setor<input name="nome" required maxLength={120} autoFocus defaultValue={String(record?.nome ?? '')} /></label>
          <label className="field-label">Descrição<textarea name="descricao" rows={3} defaultValue={String(record?.descricao ?? '')} /></label>
        </>}
        {section === 'Equipes' && <>
          {selectField('Setor', 'setorId', sectors, record?.setorId ?? record?.setor_id)}
          <label className="field-label">Nome da equipe<input name="nome" required maxLength={120} autoFocus defaultValue={String(record?.nome ?? '')} /></label>
          <label className="field-label">Descrição<textarea name="descricao" rows={3} defaultValue={String(record?.descricao ?? '')} /></label>
        </>}
        {section === 'Turnos' && <>
          <label className="field-label">Nome do turno<input name="nome" required maxLength={30} autoFocus defaultValue={String(record?.nome ?? '')} /></label>
          <label className="field-label">Horário de início<input name="horaInicio" type="time" required defaultValue={String(record?.horaInicio ?? '')} /></label>
          <label className="field-label">Horário de fim<input name="horaFim" type="time" required defaultValue={String(record?.horaFim ?? '')} /></label>
        </>}
        {section === 'Escalas' && <>
          <label className="field-label">Setor
            <select
              name="setorId"
              required
              value={selectedSectorId}
              onChange={(event) => {
                setSelectedSectorId(event.target.value);
                setSelectedTeamId('');
              }}
            >
              <option value="" disabled>Selecione</option>
              {sectors.map((sector) => (
                <option key={sector.id} value={sector.id}>{sector.nome}</option>
              ))}
            </select>
          </label>
          <label className="field-label">Equipe
            <select
              name="equipeId"
              required
              value={selectedTeamId}
              onChange={(event) => setSelectedTeamId(event.target.value)}
              disabled={!selectedSectorId || filteredTeams.length === 0}
            >
              <option value="" disabled>Selecione</option>
              {filteredTeams.map((team) => (
                <option key={team.id} value={team.id}>{team.nome}</option>
              ))}
            </select>
          </label>
          {selectField('Turno', 'turnoId', shifts, record?.turnoId)}
          <label className="field-label">Data<input name="data" type="date" required defaultValue={String(record?.data ?? '').slice(0, 10)} /></label>
          <label className="field-label">Observações<textarea name="observacoes" rows={3} maxLength={4000} defaultValue={String(record?.observacoes ?? '')} /></label>
        </>}
        {section === 'Pesquisas' && <>
          {selectField('Setor', 'setorId', sectors, record?.setor_id)}
          <label className="field-label">Título da pesquisa<input name="titulo" required maxLength={150} autoFocus defaultValue={String(record?.titulo ?? '')} /></label>
          <label className="field-label">Descrição<textarea name="descricao" rows={3} maxLength={5000} defaultValue={String(record?.descricao ?? '')} /></label>
          {!record && <p className="integration-note">A pesquisa será criada inativa. Depois de revisar as perguntas, ative-a na lista.</p>}
        </>}
        {section === 'Perguntas' && <>
          {selectField('Pesquisa', 'pesquisaId', surveys, record?.pesquisa_id)}
          <label className="field-label">Texto da pergunta<textarea name="texto" rows={3} required maxLength={2000} autoFocus defaultValue={String(record?.texto ?? '')} /></label>
          {selectField('Etapa', 'etapa', [
            { id: 'GERAL', nome: 'Geral' }, { id: 'RECEPCAO', nome: 'Recepção' },
            { id: 'TRIAGEM', nome: 'Triagem' }, { id: 'ENFERMAGEM', nome: 'Enfermagem' }, { id: 'MEDICO', nome: 'Médico' },
          ])}
          <label className="field-label">Tipo de resposta<select name="tipoResposta" required value={questionType} onChange={(event) => setQuestionType(event.target.value)}>
            <option value="TEXTO">Texto livre</option><option value="SIM_NAO">Sim ou não</option>
            <option value="OPCAO">Escolher entre alternativas</option>
            <option value="NOTA">Nota de satisfação (1 a 5)</option>
          </select></label>
          {questionType === 'NOTA' && <div className="form-grid"><label className="field-label">Nota minima<input name="notaMinima" type="number" min="1" max="4" step="1" required value={noteMinimum} onChange={(event) => setNoteMinimum(event.target.value)} /></label><label className="field-label">Nota maxima<input name="notaMaxima" type="number" min="2" max="5" step="1" required value={noteMaximum} onChange={(event) => setNoteMaximum(event.target.value)} /></label><small>A faixa deve estar entre 1 e 5 e ter limite minimo menor que o maximo.</small></div>}
          {questionType === 'OPCAO' && <label className="field-label">Alternativas (uma por linha)<textarea name="opcoes" required rows={4} maxLength={20000} defaultValue={Array.isArray(record?.opcoes) ? (record.opcoes as string[]).join('\n') : ''} placeholder={'Muito bom\nBom\nRegular\nRuim'} /><small>Cadastre de 2 a 100 alternativas sem repetir valores.</small></label>}
          <label className="field-label">Posição na pesquisa<input name="ordem" type="number" min="1" max="1000" step="1" required defaultValue={String(record?.ordem ?? 1)} /></label>
          <label className="form-check"><input name="obrigatoria" type="checkbox" defaultChecked={record ? Boolean(record.obrigatoria) : true} /><span>Resposta obrigatória</span></label>
        </>}
        {section === 'Usuários' && <>
          <label className="field-label">Nome completo<input name="nome" required maxLength={150} autoFocus defaultValue={String(record?.nome ?? '')} /></label>
          <label className="field-label">E-mail<input name="email" type="email" required maxLength={254} defaultValue={String(record?.email ?? '')} /></label>
          <label className="field-label">Perfil<select name="perfilId" required value={selectedProfileId} onChange={(event) => setSelectedProfileId(event.target.value)}><option value="" disabled>Selecione um perfil</option>{profiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name}</option>)}</select></label>
          {selectedProfileCode === 'ADMIN_SETOR' && <label className="field-label">Setores autorizados<select name="setorIds" multiple required size={Math.min(6, Math.max(2, sectors.length))} value={selectedSectorIds} onChange={(event) => setSelectedSectorIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}>{sectors.map((sector) => <option key={sector.id} value={sector.id}>{sector.nome}</option>)}</select><small>Use Ctrl (Windows) ou Command (Mac) para selecionar mais de um setor.</small></label>}
          {!record && <p className="integration-note">O sistema solicitará o envio de um convite. A entrega depende da configuração de e-mail do backend.</p>}
        </>}
        <div className="dialog-actions"><Button type="button" variante="secundario" onClick={onClose} disabled={busy}>Cancelar</Button><Button type="submit" disabled={busy || loadingOptions}>{busy ? section === 'Usuários' ? 'Cadastrando...' : 'Salvando...' : record ? 'Salvar alterações' : 'Salvar'}</Button></div>
      </form>
    </section>
  </div>;
}

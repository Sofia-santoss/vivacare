import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiClientError, createPublicSurveyDraft, getPublicSurvey, savePublicSurveyDraftAnswer, submitOmbudsmanRequest, submitPublicSurvey } from '../api/client';
import type { ManifestationType, PublicAnswerValue, PublicSurvey, PublicSurveyQuestion } from '../api/contracts';
import { formatBrazilPhone, shouldOfferOmbudsmanForNps, validateContactRequest, validateNps } from '../domain/validation.js';
import { Button } from './Button';

type Screen = 'access' | 'welcome' | 'questions' | 'nps' | 'thanks' | 'care' | 'contact' | 'done';
type Answers = Record<string, PublicAnswerValue | undefined>;

const previewSurvey: PublicSurvey = {
  id: 'preview-survey',
  publicCode: '00000000-0000-4000-8000-000000000001',
  title: 'Pesquisa de demonstração',
  description: 'Prévia local para conhecer o fluxo. Nenhuma resposta será salva.',
  sectorName: 'Recepção',
  questions: [
    { id: 'preview-recepcao', text: 'Como foi o atendimento da Recepção?', stage: 'RECEPCAO', answerType: 'NOTA', required: true, position: 1, options: [] },
    { id: 'preview-triagem', text: 'Como foi o atendimento da Triagem?', stage: 'TRIAGEM', answerType: 'NOTA', required: true, position: 2, options: [] },
    { id: 'preview-enfermagem', text: 'Como foi o atendimento da Enfermagem?', stage: 'ENFERMAGEM', answerType: 'NOTA', required: true, position: 3, options: [] },
    { id: 'preview-medico', text: 'Como foi o atendimento da equipe médica?', stage: 'MEDICO', answerType: 'NOTA', required: true, position: 4, options: [] },
  ],
};
const ratingLabels = ['Muito ruim', 'Ruim', 'Regular', 'Bom', 'Muito bom'];
const stageLabels: Record<string, string> = {
  GERAL: 'Geral', RECEPCAO: 'Recepção', TRIAGEM: 'Triagem', ENFERMAGEM: 'Enfermagem', MEDICO: 'Médico',
};
const screenLabels: Record<Screen, string> = {
  access: 'Acesso à pesquisa', welcome: 'Boas-vindas', questions: 'Perguntas da pesquisa',
  nps: 'Recomendação do hospital', thanks: 'Pesquisa enviada', care: 'Contato com a Ouvidoria',
  contact: 'Dados de contato para a Ouvidoria', done: 'Confirmação da pesquisa',
};

function isDraftSchemaUnavailable(error: unknown): boolean {
  return error instanceof ApiClientError
    && error.status === 503
    && error.message === 'Submissão temporariamente indisponível por incompatibilidade de schema.';
}

function RatingFace({ index }: { index: number }) {
  const mouths = [
    'M7.5 17c1.2-2.1 2.7-3.1 4.5-3.1s3.3 1 4.5 3.1',
    'M8 16.5c1.1-1.5 2.4-2.2 4-2.2s2.9.7 4 2.2',
    'M8 16h8',
    'M8 15.3c1.1 1.5 2.4 2.2 4 2.2s2.9-.7 4-2.2',
    'M7.5 14.8c1.2 2.1 2.7 3.1 4.5 3.1s3.3-1 4.5-3.1',
  ];
  return <svg className="face face-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><circle cx="9" cy="10" r=".7" fill="currentColor" /><circle cx="15" cy="10" r=".7" fill="currentColor" /><path d={mouths[index] ?? 'M8 16h8'} /></svg>;
}

function Brand() {
  return <div className="brand" aria-label="Fundação Hospitalar Dr. Oswaldo Diesel">
    <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
    <span className="brand-name">FHDOD<small>Fundação Hospitalar<br />Dr. Oswaldo Diesel</small></span>
  </div>;
}

function BackButton({ onClick }: { onClick: () => void }) {
  return <button className="flow-back" type="button" onClick={onClick}>← Voltar</button>;
}

function validateAnswer(question: PublicSurveyQuestion, value: PublicAnswerValue | undefined): string | null {
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    return question.required ? 'Responda esta pergunta para continuar.' : null;
  }
  if (question.answerType === 'NOTA') {
    const minimum = question.minRating ?? 1;
    const maximum = question.maxRating ?? 5;
    if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum) {
      return `Escolha uma nota de ${minimum} a ${maximum} para continuar.`;
    }
  }
  if (question.answerType === 'TEXTO' && (typeof value !== 'string' || value.length > 4000)) {
    return 'A resposta deve ter até 4.000 caracteres.';
  }
  if (question.answerType === 'OPCAO' && (question.options.length < 2 || typeof value !== 'string' || !question.options.includes(value))) {
    return 'A resposta deve ter até 200 caracteres.';
  }
  if (question.answerType === 'SIM_NAO' && typeof value !== 'boolean') {
    return 'Escolha “Sim” ou “Não” para continuar.';
  }
  return null;
}

export function PublicSurveyFlow({ onStaffLogin }: { onStaffLogin: () => void }) {
  const query = new URLSearchParams(window.location.search);
  const previewMode = query.get('preview') === '1';
  const pathCode = window.location.pathname.match(/^\/pesquisa\/([^/]+)\/?$/)?.[1];
  const initialCode = query.get('codigo') ?? (pathCode ? decodeURIComponent(pathCode) : '');
  const [screen, setScreen] = useState<Screen>('access');
  const [survey, setSurvey] = useState<PublicSurvey | null>(null);
  const [questionIndex, setQuestionIndex] = useState(0);
  const [answers, setAnswers] = useState<Answers>({});
  const [nps, setNps] = useState<number | null>(null);
  const [manifestationType, setManifestationType] = useState<ManifestationType>('RECLAMACAO');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [statement, setStatement] = useState('');
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [draftUnavailable, setDraftUnavailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [contactProtocol, setContactProtocol] = useState('');
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [wantsContact, setWantsContact] = useState<boolean | null>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const surveyKey = useRef<string | null>(null);
  const draftToken = useRef<string | null>(null);
  const contactKey = useRef<string | null>(null);

  useEffect(() => { screenRef.current?.focus(); }, [screen]);

  const go = (next: Screen) => { setError(''); setScreen(next); };
  const currentQuestion = survey?.questions[questionIndex];
  const ratingMinimum = currentQuestion?.minRating ?? 1;
  const ratingMaximum = currentQuestion?.maxRating ?? 5;
  const ratingValues = currentQuestion?.answerType === 'NOTA'
    ? Array.from({ length: ratingMaximum - ratingMinimum + 1 }, (_, index) => ratingMinimum + index)
    : [];
  const completedSteps = screen === 'questions' ? questionIndex + 1 : screen === 'nps' ? (survey?.questions.length ?? 0) + 1 : screen === 'thanks' || screen === 'care' ? (survey?.questions.length ?? 0) + 2 : screen === 'contact' || screen === 'done' ? (survey?.questions.length ?? 0) + 3 : 0;
  const totalSteps = (survey?.questions.length ?? 0) + 3;
  const progress = totalSteps && completedSteps ? Math.round((completedSteps / totalSteps) * 100) : 0;

  const loadSurvey = async (codeValue: string) => {
    const code = codeValue.trim();
    if (!code) { setError('Abra a pesquisa pelo link ou pelo QR Code do seu setor.'); return; }
    setBusy(true);
    setError('');
    try {
      const result = await getPublicSurvey(code);
      setSurvey(result);
      draftToken.current = null;
      setAnswers({});
      setNps(null);
      setQuestionIndex(0);
      surveyKey.current = null;
      go('welcome');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível carregar a pesquisa.');
    } finally {
      setBusy(false);
    }
  };
  const openPreview = () => {
    setSurvey(previewSurvey);
    draftToken.current = null;
    setQuestionIndex(0);
    setAnswers({});
    setNps(null);
    setContactProtocol('');
    setContactSubmitted(false);
    setWantsContact(null);
    setDraftUnavailable(false);
    surveyKey.current = null;
    contactKey.current = null;
    go('welcome');
  };
  const setAnswer = (questionId: string, value: PublicAnswerValue) => {
    surveyKey.current = null;
    setAnswers((previous) => ({ ...previous, [questionId]: value }));
    setError('');
  };

  const advanceQuestion = () => {
    if (questionIndex < (survey?.questions.length ?? 0) - 1) setQuestionIndex((index) => index + 1);
    else go('nps');
  };

  const startSurvey = async () => {
    if (!survey) { setError('Carregue uma pesquisa antes de começar.'); return; }
    if (previewMode) { go(survey.questions.length ? 'questions' : 'nps'); return; }
    setBusy(true); setError('');
    try {
      draftToken.current = await createPublicSurveyDraft(survey.publicCode);
      go(survey.questions.length ? 'questions' : 'nps');
    } catch (requestError) {
      if (isDraftSchemaUnavailable(requestError)) {
        draftToken.current = null;
        setDraftUnavailable(true);
        go(survey.questions.length ? 'questions' : 'nps');
        return;
      }
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível iniciar a pesquisa.');
    } finally { setBusy(false); }
  };

  const nextQuestion = async () => {
    if (!currentQuestion) { go('nps'); return; }
    const value = answers[currentQuestion.id];
    const validation = validateAnswer(currentQuestion, value);
    if (validation) { setError(validation); return; }
    if (!previewMode) {
      const token = draftToken.current;
      if (!token && !draftUnavailable) { setError('Não foi possível iniciar o salvamento seguro. Recomece a pesquisa.'); return; }
      if (token) {
        if (!survey) { setError('A pesquisa não está disponível.'); return; }
        setBusy(true); setError('');
        try {
          const persistedValue = typeof value === 'string' && !value.trim() ? null : value ?? null;
          await savePublicSurveyDraftAnswer(survey.publicCode, token, currentQuestion.id, persistedValue);
        }
        catch (requestError) {
          if (isDraftSchemaUnavailable(requestError)) {
            draftToken.current = null;
            setDraftUnavailable(true);
            advanceQuestion();
            return;
          }
          setError(requestError instanceof Error ? requestError.message : 'Não foi possível salvar esta resposta. Tente novamente.');
          return;
        } finally { setBusy(false); }
      }
    }
    advanceQuestion();
  };

  const skipQuestion = async () => {
    if (!currentQuestion || currentQuestion.required) return;
    if (!previewMode) {
      const token = draftToken.current;
      if (!token && !draftUnavailable) { setError('Não foi possível iniciar o salvamento seguro. Recomece a pesquisa.'); return; }
      if (token) {
        if (!survey) { setError('A pesquisa não está disponível.'); return; }
        setBusy(true); setError('');
        try { await savePublicSurveyDraftAnswer(survey.publicCode, token, currentQuestion.id, null); }
        catch (requestError) {
          if (isDraftSchemaUnavailable(requestError)) {
            draftToken.current = null;
            setDraftUnavailable(true);
          } else {
            setError(requestError instanceof Error ? requestError.message : 'Não foi possível salvar esta alteração. Tente novamente.');
            return;
          }
        } finally { setBusy(false); }
      }
    }
    setAnswers((previous) => { const next = { ...previous }; delete next[currentQuestion.id]; return next; });
    advanceQuestion();
  };
  const goBack = () => {
    setError('');
    if (screen === 'welcome') go('access');
    else if (screen === 'questions' && questionIndex > 0) setQuestionIndex((index) => index - 1);
    else if (screen === 'questions') go('welcome');
    else if (screen === 'nps') {
      if (survey?.questions.length) setQuestionIndex(survey.questions.length - 1);
      go(survey?.questions.length ? 'questions' : 'welcome');
    } else if (screen === 'care' || screen === 'done') go('thanks');
    else if (screen === 'contact') go('care');
  };

  const submitSurvey = async () => {
    const validation = validateNps(nps);
    if (validation) { setError(validation.message); return; }
    if (!survey) { setError('Carregue uma pesquisa antes de enviar.'); return; }
    if (previewMode) { go('thanks'); return; }
    setBusy(true);
    setError('');
    surveyKey.current ??= window.crypto.randomUUID();
    const payload = {
      nps: nps!,
      answers: survey.questions
        .filter((question) => {
          const value = answers[question.id];
          return value !== undefined && !(typeof value === 'string' && !value.trim() && !question.required);
        })
        .map((question) => ({ questionId: question.id, value: answers[question.id]! })),
    };
    try {
      await submitPublicSurvey(survey.publicCode, payload, surveyKey.current, draftToken.current ?? undefined);
      draftToken.current = null;
      go('thanks');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível enviar a pesquisa.');
    } finally {
      setBusy(false);
    }
  };

  const submitContact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const validation = validateContactRequest({ statement, phone, consent });
    if (validation) { setError(validation.message); return; }
    if (previewMode) {
      setContactSubmitted(true);
      setWantsContact(true);
      go('done');
      return;
    }
    setBusy(true);
    setError('');
    contactKey.current ??= window.crypto.randomUUID();
    try {
      const result = await submitOmbudsmanRequest({
        type: manifestationType,
        ...(name.trim() ? { name: name.trim() } : {}),
        phone,
        statement: statement.trim(),
        consent: true,
      }, contactKey.current);
      setContactProtocol(result.protocol ?? '');
      setContactSubmitted(true);
      setWantsContact(true);
      go('done');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Não foi possível enviar a solicitação à Ouvidoria.');
    } finally {
      setBusy(false);
    }
  };

  const reset = () => {
    setSurvey(null); draftToken.current = null; setQuestionIndex(0); setAnswers({}); setNps(null);
    setDraftUnavailable(false);
    setManifestationType('RECLAMACAO'); setName(''); setPhone(''); setStatement(''); setConsent(false);
    setContactProtocol(''); setContactSubmitted(false); setWantsContact(null);
    surveyKey.current = null; contactKey.current = null; go('access');
  };

  const questionValue = currentQuestion ? answers[currentQuestion.id] : undefined;

  return <main className="page">
    <section className="survey">
      <header className="topbar"><Brand /><span className="survey-name">{previewMode ? 'Prévia local' : survey ? survey.title : 'Pesquisa VivaCare'}</span></header>
      {progress > 0 && <div className="progress-wrap">
        <div className="progress-meta"><span>Progresso</span><span>{progress}%</span></div>
        <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>
      </div>}
      {draftUnavailable && !['thanks', 'done'].includes(screen) && <p className="draft-storage-notice" role="status">O salvamento automático está indisponível. Suas respostas ficarão nesta página até o envio; não feche nem atualize a tela.</p>}
      {screen === 'access' && <div className="screen access-screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <div className="welcome-art" aria-hidden="true"><span>✚</span></div>
        <div className="eyebrow">SUA OPINIÃO É IMPORTANTE</div><h1>Queremos saber como foi sua experiência.</h1>
        {previewMode ? <>
          <div className="info-card"><span className="info-icon">▣</span><span><small>PRÉVIA LOCAL</small><strong>Explore as telas sem banco ou QR Code</strong></span></div>
          <div className="privacy-card"><span>♧</span><p>As respostas desta demonstração não são salvas e nenhum dado é enviado.</p></div>
          <Button className="bottom-action" onClick={openPreview}>Abrir prévia local</Button>
        </> : <>
          <div className="info-card"><span className="info-icon">▣</span><span><small>ACESSO À PESQUISA</small><strong>Use o link ou QR Code do seu setor</strong></span></div>
          <div className="privacy-card"><span>♧</span><p>A pesquisa abre pelo link ou QR Code fornecido pelo hospital. Não é necessário digitar código.</p></div>
          {error && <p className="error-message" role="alert">{error}</p>}
          <Button className="bottom-action" onClick={() => void loadSurvey(initialCode)} processando={busy} disabled={busy || !initialCode}>{busy ? 'Carregando pesquisa...' : 'Começar avaliação'}</Button>
          {!initialCode && <p className="muted">Abra o link recebido ou leia o QR Code do setor para continuar.</p>}
        </>}
        <button className="staff-link" onClick={onStaffLogin}>Acesso da equipe</button>
      </div>}      {screen === 'welcome' && <div className="screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <BackButton onClick={goBack} /><div className="eyebrow">BOAS-VINDAS</div><h1>Sua opinião ajuda a melhorar nosso atendimento.</h1>
        <div className="info-card"><span className="info-icon">▤</span><span><small>{survey?.sectorName}</small><strong>{survey?.title}</strong></span></div>
        {survey?.description && <p className="helper">{survey.description}</p>}
        <div className="time-note"><span>◷</span> Leva menos de 2 minutos.</div>
        <ul className="promise-list"><li><span>✳</span> Uma pergunta por tela</li><li><span>♧</span> Respostas usadas para melhorar o cuidado</li><li><span>♡</span> Participação voluntária</li></ul>
        <Button className="bottom-action" onClick={() => void startSurvey()} processando={busy} disabled={busy}>Começar</Button>
      </div>}
      {screen === 'questions' && currentQuestion && <div className="screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <BackButton onClick={goBack} /><div className="eyebrow">{stageLabels[currentQuestion.stage] ?? currentQuestion.stage.replaceAll('_', ' ')}</div><h1>{currentQuestion.text}</h1>
        {currentQuestion.answerType === 'NOTA' && <>
          <p className="helper">Toque na nota que melhor representa sua experiência.</p>
          <div className="rating-grid" role="group" aria-label={`Avaliação de ${ratingMinimum} a ${ratingMaximum}`}>
            {ratingValues.map((rating) => <button key={rating} className={'rating-option ' + (questionValue === rating ? 'selected' : '')} onClick={() => setAnswer(currentQuestion.id, rating)} aria-label={`Nota ${rating}: ${ratingLabels[rating - 1] ?? 'avaliação'}`} aria-pressed={questionValue === rating}><RatingFace index={Math.round(((rating - ratingMinimum) / Math.max(1, ratingMaximum - ratingMinimum)) * 4)} /><span>{rating}</span><small>{ratingLabels[rating - 1] ?? 'Nota'}</small></button>)}
          </div>
        </>}
        {currentQuestion.answerType === 'TEXTO' && <>
          <label className="field-label" htmlFor="question-answer">Sua resposta</label>
          <textarea id="question-answer" maxLength={4000} value={typeof questionValue === 'string' ? questionValue : ''} onChange={(event) => setAnswer(currentQuestion.id, event.target.value)} placeholder="Escreva sua resposta" />
        </>}
        {currentQuestion.answerType === 'OPCAO' && <div className="button-stack" role="group" aria-label="Escolha uma alternativa">
          {currentQuestion.options.map((option) => <Button key={option} variante={questionValue === option ? 'principal' : 'secundario'} aria-pressed={questionValue === option} onClick={() => setAnswer(currentQuestion.id, option)}>{option}</Button>)}
        </div>}
        {currentQuestion.answerType === 'SIM_NAO' && <div className="button-stack" role="group" aria-label="Escolha Sim ou Não">
          {[true, false].map((value) => <Button key={String(value)} variante={questionValue === value ? 'principal' : 'secundario'} aria-pressed={questionValue === value} onClick={() => setAnswer(currentQuestion.id, value)}>{value ? 'Sim' : 'Não'}</Button>)}
        </div>}
        {!currentQuestion.required && <button type="button" className="skip-question" onClick={() => void skipQuestion()} disabled={busy}>Pular esta pergunta</button>}
        {error && <p className="error-message" role="alert">{error}</p>}
        <Button className="bottom-action" onClick={() => void nextQuestion()} processando={busy} disabled={busy}>Continuar</Button>
      </div>}
      {screen === 'nps' && <div className="screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <BackButton onClick={goBack} /><div className="eyebrow">RECOMENDAÇÃO</div><h1>De 0 a 10, quanto você recomendaria este hospital?</h1><p className="helper">0 significa pouco provável e 10, muito provável.</p>
        <div className="nps-grid" role="group" aria-label="Nota de recomendação de 0 a 10">{Array.from({ length: 11 }, (_, value) => <button key={value} className={'nps-option nps-' + (value < 7 ? 'low' : value < 9 ? 'mid' : 'high') + (nps === value ? ' selected' : '')} onClick={() => { setNps(value); surveyKey.current = null; setError(''); }} aria-pressed={nps === value}>{value}</button>)}</div>
        <div className="scale-captions"><span>Pouco provável</span><span>Muito provável</span></div><div className="nps-legend"><span>0–6</span><span>7–8</span><span>9–10</span></div>
        {error && <p className="error-message" role="alert">{error}</p>}<Button className="bottom-action" onClick={submitSurvey} processando={busy} disabled={busy}>{busy ? 'Enviando resposta...' : 'Enviar pesquisa'}</Button>
      </div>}
      {screen === 'thanks' && <div className="screen done-screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <div className="eyebrow">{previewMode ? 'PRÉVIA LOCAL' : 'RESPOSTA REGISTRADA'}</div><div className="done-icon">✓</div><h1>Obrigado por participar!</h1>
        <p className="helper">{previewMode ? 'Prévia local: a resposta não foi salva nem enviada.' : 'Sua resposta foi enviada de forma anônima.'}</p>
        <Button className="bottom-action" onClick={() => shouldOfferOmbudsmanForNps(nps) ? go('contact') : go('done')}>{shouldOfferOmbudsmanForNps(nps) ? 'Continuar para a Ouvidoria' : 'Continuar'}</Button>
      </div>}
      {screen === 'care' && <div className="screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <BackButton onClick={goBack} /><div className="eyebrow">CUIDADO E ESCUTA</div><h1>Podemos entender melhor o que aconteceu?</h1><div className="care-illustration" aria-hidden="true">♡</div>
        <p className="helper">Sua resposta da pesquisa já foi enviada anonimamente. Se quiser, abra uma solicitação separada para a Ouvidoria. Os dados de contato não serão vinculados à pesquisa.</p>
        <div className="button-stack"><Button onClick={() => { setWantsContact(null); go('contact'); }}>Sim, quero falar com a Ouvidoria</Button><Button variante="secundario" onClick={() => { setWantsContact(false); go('done'); }}>Não, obrigado</Button></div>
      </div>}
      {screen === 'contact' && <div className="screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <BackButton onClick={goBack} /><div className="eyebrow">OUVIDORIA · CONSENTIMENTO E PRIVACIDADE</div><h1>{shouldOfferOmbudsmanForNps(nps) ? 'Sentimos que sua experiência poderia ter sido melhor. Quer contar à Ouvidoria como podemos melhorar?' : 'Como podemos encaminhar seu relato?'}</h1>
        <form className="contact-form" onSubmit={submitContact}>
          <p className="helper">Esta solicitação é separada da pesquisa e inclui os dados que você informar.</p>
          <label className="field-label" htmlFor="manifestation-type">Tipo de manifestação</label>
          <select id="manifestation-type" value={manifestationType} onChange={(event) => { setManifestationType(event.target.value as ManifestationType); contactKey.current = null; }}>
            <option value="RECLAMACAO">Reclamação</option><option value="SUGESTAO">Sugestão</option><option value="ELOGIO">Elogio</option>
          </select>
          <label className="field-label" htmlFor="contact-name">Nome (opcional)</label><input id="contact-name" autoComplete="name" maxLength={150} value={name} onChange={(event) => { setName(event.target.value); contactKey.current = null; }} placeholder="Como podemos chamar você?" />
          <label className="field-label" htmlFor="contact-phone">Telefone para retorno</label><input id="contact-phone" type="tel" inputMode="tel" autoComplete="tel" maxLength={15} value={phone} onChange={(event) => { setPhone(formatBrazilPhone(event.target.value)); contactKey.current = null; }} placeholder="(11) 98888-1234" />
          <label className="field-label" htmlFor="contact-statement">Conte sua experiência</label><textarea id="contact-statement" value={statement} onChange={(event) => { setStatement(event.target.value); contactKey.current = null; }} placeholder="Conte o que aconteceu." maxLength={5000} />
          <label className="consent"><input type="checkbox" checked={consent} onChange={(event) => { setConsent(event.target.checked); contactKey.current = null; }} /><span>Autorizo a Ouvidoria a entrar em contato pelo telefone informado.</span></label>
          {error && <p className="error-message" role="alert">{error}</p>}
          <Button type="submit" className="bottom-action" processando={busy} disabled={busy}>{busy ? 'Enviando solicitação...' : 'Enviar para a Ouvidoria'}</Button>
        </form>
      </div>}
      {screen === 'done' && <div className="screen done-screen" ref={screenRef} tabIndex={-1} role="region" aria-label={screenLabels[screen]}>
        <div className="eyebrow">PESQUISA CONCLUÍDA</div><div className="done-icon">✓</div><h1>Obrigado!</h1>
        <div className="submission-summary"><strong>Resumo</strong><div><span>Perguntas</span><b>{survey?.questions.filter((question) => answers[question.id] !== undefined).length ?? 0} respondidas</b></div><div><span>Recomendação</span><b>{nps === null ? 'Não informada' : `${nps} de 10`}</b></div><div><span>Contato com a Ouvidoria</span><b>{contactSubmitted ? previewMode ? 'Prévia local (não enviada)' : 'Solicitação enviada' : wantsContact ? 'Não enviada' : 'Não solicitado'}</b></div></div>
        {contactProtocol && <p className="helper">Protocolo da Ouvidoria: <strong>{contactProtocol}</strong></p>}
        {wantsContact && !contactSubmitted && <p className="error-message" role="status">A solicitação de contato não foi enviada.</p>}
        <Button className="bottom-action" onClick={reset}>Encerrar</Button>
      </div>}
    </section>
    <p className="page-foot">VivaCare · Cuidar também é ouvir</p>
  </main>;
}

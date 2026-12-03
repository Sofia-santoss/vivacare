import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Dashboard } from './Dashboard';
import { PublicSurveyFlow } from './components/PublicSurveyFlow';
import { Button } from './components/Button';
import { validatePasswordConfirmation } from './domain/validation.js';
import { acceptStaffInvite, completePasswordReset, getStaffSession, loginStaff, logoutStaff, requestPasswordReset } from './api/client';
import type { StaffUser } from './api/contracts';

type StaffView = 'patient' | 'login' | 'dashboard';

function Brand() {
  return <div className="brand" aria-label="Fundação Hospitalar Dr. Oswaldo Diesel">
    <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
    <span className="brand-name">FHDOD<small>Fundação Hospitalar<br />Dr. Oswaldo Diesel</small></span>
  </div>;
}

export function App() {
  const [staffView, setStaffView] = useState<StaffView>(['/primeiro-acesso', '/redefinir-senha'].includes(window.location.pathname) ? 'login' : 'patient');
  const [knownUser, setKnownUser] = useState<StaffUser | null>(null);
  const [previewMode, setPreviewMode] = useState(false);
  useEffect(() => {
    void getStaffSession().then((result) => {
      if (result.authenticated) setKnownUser(result.user);
    }).catch(() => undefined);
  }, []);
  const leaveDashboard = async () => {
    if (!previewMode) await logoutStaff().catch(() => undefined);
    setKnownUser(null);
    setPreviewMode(false);
    setStaffView('patient');
  };
  if (staffView === 'dashboard') return <Dashboard onBack={() => void leaveDashboard()} user={previewMode ? null : knownUser} previewMode={previewMode} />;
  if (staffView === 'login') return <ManagementLogin onBack={() => setStaffView('patient')} onPreview={() => { setPreviewMode(true); setStaffView('dashboard'); }} onAuthenticated={(user) => { setKnownUser(user); setPreviewMode(false); setStaffView('dashboard'); }} />;
  return <PublicSurveyFlow onStaffLogin={() => {
    void getStaffSession().then((result) => {
      if (result.authenticated && result.user && !result.user.mustChangePassword) {
        setKnownUser(result.user);
        setPreviewMode(false);
        setStaffView('dashboard');
      } else setStaffView('login');
    }).catch(() => setStaffView('login'));
  }} />;
}
function ManagementLogin({ onBack, onPreview, onAuthenticated }: { onBack: () => void; onPreview: () => void; onAuthenticated: (user: StaffUser) => void }) {
  const inviteToken = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') ?? '';
  const isResetLink = window.location.pathname === '/redefinir-senha';
  const resetToken = isResetLink ? inviteToken : '';
  const [authScreen, setAuthScreen] = useState<'login' | 'forgot' | 'new-password' | 'reset-password'>(isResetLink ? 'reset-password' : window.location.pathname === '/primeiro-acesso' ? 'new-password' : 'login');
  const [message, setMessage] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPasswords, setShowNewPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setMessage('');
    try {
      const result = await loginStaff(String(fields.get('email') ?? ''), String(fields.get('password') ?? ''));
      if (result.user.mustChangePassword) {
        setAuthScreen('forgot');
        setMessage('Sua conta exige uma nova senha. Solicite a redefinição pelo e-mail cadastrado para continuar.');
        return;
      }
      onAuthenticated(result.user);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível entrar. Tente novamente.');
    } finally {
      setBusy(false);
    }
  };
  const submitPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const validation = validatePasswordConfirmation(
      String(fields.get('new-password') ?? ''),
      String(fields.get('confirm-password') ?? ''),
    );
    if (validation) {
      setMessage(validation.message);
      return;
    }
    if (!inviteToken) {
      setMessage('O primeiro acesso só funciona pelo link de convite enviado pela administração.');
      return;
    }
    const newPassword = String(fields.get('new-password') ?? '');
    if (newPassword.length < 12) {
      setMessage('A senha precisa ter pelo menos 12 caracteres.');
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      await acceptStaffInvite(inviteToken, newPassword);
      window.history.replaceState({}, '', '/');
      setMessage('Conta ativada. Agora entre com seu e-mail e a senha criada.');
      setAuthScreen('login');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Não foi possível atualizar a senha.');
    } finally {
      setBusy(false);
    }
  };
  const submitRecovery = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get('email') ?? '');
    setBusy(true);
    try { await requestPasswordReset(email); setMessage('Se a conta estiver cadastrada, enviaremos as instruções para o e-mail informado.'); }
    catch { setMessage('Não foi possível processar a solicitação agora. Tente novamente mais tarde.'); }
    finally { setBusy(false); }
  };
  const submitResetPassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('new-password') ?? '');
    const validation = validatePasswordConfirmation(password, String(fields.get('confirm-password') ?? ''));
    if (validation) { setMessage(validation.message); return; }
    if (password.length < 12) { setMessage('A senha precisa ter pelo menos 12 caracteres.'); return; }
    if (!resetToken) { setMessage('O link está inválido ou expirou. Solicite uma nova redefinição.'); return; }
    setBusy(true); setMessage('');
    try {
      await completePasswordReset(resetToken, password);
      window.history.replaceState({}, '', '/');
      setMessage('Senha atualizada. Entre com sua nova senha.');
      setAuthScreen('login');
    } catch { setMessage('O link está inválido ou expirou. Solicite uma nova redefinição.'); }
    finally { setBusy(false); }
  };
  const changeAuthScreen = (next: 'login' | 'forgot' | 'new-password' | 'reset-password') => {
    setMessage('');
    setAuthScreen(next);
  };
  const pageTitle = authScreen === 'forgot' ? 'Recuperar senha' : authScreen === 'new-password' || authScreen === 'reset-password' ? 'Criar nova senha' : 'Acesso da equipe';

  return <main className="management-login-page">
    <header className="login-heading"><button className="login-back" onClick={onBack}>← Voltar para pesquisa</button><div><div className="eyebrow">ACESSO SEGURO</div><h1>VivaCare · {pageTitle}</h1><p>Área da equipe da Fundação Hospitalar Dr. Oswaldo Diesel.</p></div></header>
    {message && <p className="login-message" role="alert">{message}</p>}
    <div className="login-cards login-single">
      {authScreen === 'login' && <section className="dashboard-card login-card"><Brand /><h2>Entrar no VivaCare</h2><p>Acesse o painel de gestão da experiência do paciente.</p><form onSubmit={submitLogin}>
        <label className="field-label" htmlFor="staff-email">E-mail</label><input id="staff-email" name="email" type="email" autoComplete="username" required placeholder="nome@hospital.org.br" />
        <label className="field-label" htmlFor="staff-password">Senha</label><div className="password-field"><input id="staff-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required /><button type="button" aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'} onClick={() => setShowPassword((value) => !value)}>{showPassword ? 'Ocultar' : 'Mostrar'}</button></div>
        <Button type="submit" disabled={busy}>{busy ? 'Entrando...' : 'Entrar'}</Button><button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('forgot')}>Esqueci minha senha</button><button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('new-password')}>Primeiro acesso · criar senha</button>
      </form></section>}
      {authScreen === 'forgot' && <section className="dashboard-card login-card"><Brand /><h2>Recuperar senha</h2><p>Informe seu e-mail institucional. Se houver uma conta ativa, enviaremos um link para redefinir sua senha.</p><form onSubmit={submitRecovery}>
        <label className="field-label" htmlFor="recovery-email">E-mail cadastrado</label><input id="recovery-email" name="email" type="email" autoComplete="email" required placeholder="nome@hospital.org.br" />
        <Button type="submit" disabled={busy}>{busy ? 'Enviando...' : 'Solicitar recuperação'}</Button><button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('login')}>Voltar para entrar</button>
      </form></section>}
      {authScreen === 'new-password' && <section className="dashboard-card login-card"><Brand /><h2>Crie sua senha de acesso</h2><p>{inviteToken ? 'Escolha uma senha para ativar sua conta.' : 'Abra o link de convite enviado pela administração para ativar sua conta.'}</p>{inviteToken && <form onSubmit={submitPassword}>
        <label className="field-label" htmlFor="new-password">Nova senha</label><input id="new-password" name="new-password" type={showNewPasswords ? 'text' : 'password'} autoComplete="new-password" minLength={12} required />
        <label className="field-label" htmlFor="confirm-password">Confirmar nova senha</label><input id="confirm-password" name="confirm-password" type={showNewPasswords ? 'text' : 'password'} autoComplete="new-password" minLength={12} required />
        <button className="text-link" type="button" onClick={() => setShowNewPasswords((value) => !value)}>{showNewPasswords ? 'Ocultar senhas' : 'Mostrar senhas'}</button>
        <Button type="submit" disabled={busy}>{busy ? 'Ativando conta...' : 'Ativar conta'}</Button><button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('login')}>Voltar para entrar</button>
      </form>}{!inviteToken && <button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('login')}>Voltar para entrar</button>}</section>}
      {authScreen === 'reset-password' && <section className="dashboard-card login-card"><Brand /><h2>Defina uma nova senha</h2><p>{resetToken ? 'Escolha uma senha nova para acessar sua conta.' : 'O link está inválido ou expirou. Solicite uma nova redefinição.'}</p>{resetToken && <form onSubmit={submitResetPassword}>
        <label className="field-label" htmlFor="reset-new-password">Nova senha</label><input id="reset-new-password" name="new-password" type="password" autoComplete="new-password" minLength={12} required />
        <label className="field-label" htmlFor="reset-confirm-password">Confirmar nova senha</label><input id="reset-confirm-password" name="confirm-password" type="password" autoComplete="new-password" minLength={12} required />
        <Button type="submit" disabled={busy}>{busy ? 'Atualizando...' : 'Redefinir senha'}</Button>
      </form>}{!resetToken && <button className="text-link auth-link" type="button" onClick={() => changeAuthScreen('forgot')}>Solicitar outro link</button>}</section>}
    </div>
    <aside className="preview-access"><strong>Prévia para apresentação</strong><p>Esta opção abre a interface sem autenticar e não concede acesso protegido nem consulta dados.</p><Button variante="secundario" onClick={onPreview}>Visualizar painel sem autenticação</Button></aside>
  </main>;
}

import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';

export type PasswordResetDelivery = (message: { email: string; name: string; url: string }) => Promise<void>;
const digest = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

export class PasswordResetService {
  constructor(private readonly pool: Pool, private readonly deliver: PasswordResetDelivery) {}

  async request(emailValue: string, urlBase: string): Promise<void> {
    const email = emailValue.trim().toLowerCase();
    const found = await this.pool.query<{ id: string; nome: string; email: string }>(
      'SELECT id::text,nome,email FROM public.usuarios WHERE lower(email)=$1 AND ativo=true LIMIT 1', [email],
    );
    const user = found.rows[0];
    if (!user) return;
    const token = randomBytes(32).toString('base64url');
    const inserted = await this.pool.query(
      "INSERT INTO public.tokens_redefinicao_senha(token_hash,usuario_id,expira_em) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '30 minutes') ON CONFLICT(usuario_id) DO UPDATE SET token_hash=EXCLUDED.token_hash,criado_em=CURRENT_TIMESTAMP,expira_em=EXCLUDED.expira_em RETURNING usuario_id",
      [digest(token), user.id],
    );
    if (!inserted.rowCount) return;
    const url = new URL(urlBase);
    url.hash = new URLSearchParams({ token }).toString();
    try { await this.deliver({ email: user.email, name: user.nome, url: url.toString() }); }
    catch {
      await this.pool.query('DELETE FROM public.tokens_redefinicao_senha WHERE token_hash=$1', [digest(token)]).catch(() => undefined);
      throw new Error('PASSWORD_RESET_DELIVERY_FAILED');
    }
  }

  async complete(tokenValue: string, passwordHash: string): Promise<boolean> {
    const token = digest(tokenValue);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{ usuario_id: string }>(
        'SELECT usuario_id::text FROM public.tokens_redefinicao_senha WHERE token_hash=$1 AND expira_em>CURRENT_TIMESTAMP FOR UPDATE', [token],
      );
      const userId = found.rows[0]?.usuario_id;
      if (!userId) { await client.query('ROLLBACK'); return false; }
      const updated = await client.query(
        'UPDATE public.usuarios SET senha_hash=$2,deve_trocar_senha=false WHERE id=$1 AND ativo=true RETURNING id', [userId, passwordHash],
      );
      if (!updated.rowCount) { await client.query('ROLLBACK'); return false; }
      await client.query('UPDATE public.sessoes SET revogada_em=CURRENT_TIMESTAMP WHERE usuario_id=$1 AND revogada_em IS NULL', [userId]);
      await client.query('DELETE FROM public.tokens_redefinicao_senha WHERE token_hash=$1', [token]);
      await client.query('COMMIT');
      return true;
    } catch (error) { await client.query('ROLLBACK').catch(() => undefined); throw error; }
    finally { client.release(); }
  }
}

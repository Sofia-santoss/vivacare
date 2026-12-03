import type { Pool, PoolClient } from 'pg';
import { UsuarioError, type AtualizarUsuario, type CriarUsuario, type Usuario } from './types.js';
import { FalhaEntregaConvite } from './delivery.js';
import { createInviteToken, invitationMarkerFor } from './inviteTokens.js';

export type Convite = { email: string; nome: string; url: string; expiresAt: Date };
export type EntregarConvite = (convite: Convite) => Promise<void>;
export type PerfilDisponivel = { id: string; codigo: string; nome: string };

type UsuarioRow = { id: string; nome: string; email: string; ativo: boolean; criado_em: Date; perfil_id: string; perfil_codigo: string; perfil_nome: string; senha_hash: string; setor_ids?: string[] };

function mapear(row: UsuarioRow): Usuario {
  return {
    id: row.id, nome: row.nome, email: row.email,
    perfil: { id: row.perfil_id, codigo: row.perfil_codigo, nome: row.perfil_nome },
    ativo: row.ativo,
    convite: row.senha_hash.startsWith('invite$') ? 'pendente' : row.ativo ? 'aceito' : 'nao_aplicavel',
    setorIds: row.setor_ids ?? [],
    criadoEm: row.criado_em,
  };
}

const projection = `u.id::text, u.nome, u.email, u.ativo, u.criado_em, p.id::text AS perfil_id,
                    p.codigo AS perfil_codigo, p.nome AS perfil_nome, u.senha_hash`;

async function transacao<T>(pool: Pool, action: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await action(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally { client.release(); }
}

async function validarEscopoPerfil(client: PoolClient, hospitalId: string, profileId: string, sectorIds: string[]): Promise<string | null> {
  const profile = await client.query<{ codigo: string }>(
    `SELECT codigo FROM public.perfis WHERE id=$1`, [profileId],
  );
  const code = profile.rows[0]?.codigo;
  if (!code) return null;
  if (code === 'SUPER_ADMIN') {
    throw new UsuarioError(409, 'SUPER_ADMIN_PROTECTED', 'Não é permitido atribuir o perfil Super Admin por esta operação.');
  }
  if (code === 'ADMIN_SETOR' && sectorIds.length === 0) {
    throw new UsuarioError(400, 'SECTORS_REQUIRED', 'Selecione ao menos um setor para o perfil Gestor de Setor.');
  }
  if (code !== 'ADMIN_SETOR' && sectorIds.length > 0) {
    throw new UsuarioError(400, 'SECTORS_NOT_ALLOWED', 'Somente o perfil Gestor de Setor recebe setores associados.');
  }
  if (sectorIds.length) {
    const sectors = await client.query<{ total: string }>(
      `SELECT count(*)::text AS total FROM public.setores
        WHERE hospital_id=$1 AND ativo=true AND id=ANY($2::bigint[])`, [hospitalId, sectorIds],
    );
    if (Number(sectors.rows[0]?.total ?? 0) !== sectorIds.length) {
      throw new UsuarioError(400, 'INVALID_SECTORS', 'Um ou mais setores não pertencem ao hospital ou estão inativos.');
    }
  }
  return code;
}

async function substituirSetoresUsuario(client: PoolClient, userId: string, sectorIds: string[]): Promise<void> {
  await client.query('DELETE FROM public.usuario_setores WHERE usuario_id=$1', [userId]);
  if (sectorIds.length) {
    await client.query(
      `INSERT INTO public.usuario_setores (usuario_id,setor_id)
       SELECT $1,s.id FROM public.setores s WHERE s.id=ANY($2::bigint[])`, [userId, sectorIds],
    );
  }
}

export class UsuariosRepository {
  constructor(private readonly pool: Pool, private readonly conviteUrlBase: string, private readonly entregarConvite: EntregarConvite) {}

  async listarPerfisDisponiveis(): Promise<PerfilDisponivel[]> {
    const result = await this.pool.query<PerfilDisponivel>(
      `SELECT id::text, codigo AS code, nome AS name FROM public.perfis
        WHERE codigo <> 'SUPER_ADMIN' ORDER BY nome, id`,
    );
    return result.rows;
  }

  async listar(hospitalId: string, page: number, pageSize: number, termo?: string): Promise<{ data: Usuario[]; total: number }> {
    const offset = (page - 1) * pageSize;
    const values = [hospitalId, termo?.trim() || null];
    const filter = `u.hospital_id = $1 AND ($2::text IS NULL OR u.nome ILIKE '%' || $2 || '%' OR u.email ILIKE '%' || $2 || '%')`;
    const count = await this.pool.query<{ total: string }>(`SELECT count(*)::text AS total FROM public.usuarios u WHERE ${filter}`, values);
    const rows = await this.pool.query<UsuarioRow>(
      `SELECT ${projection},
              COALESCE(array_agg(us.setor_id::text ORDER BY us.setor_id) FILTER (WHERE us.setor_id IS NOT NULL), ARRAY[]::text[]) AS setor_ids
         FROM public.usuarios u JOIN public.perfis p ON p.id=u.perfil_id
         LEFT JOIN public.usuario_setores us ON us.usuario_id=u.id
        WHERE ${filter} GROUP BY u.id,p.id ORDER BY u.nome, u.id LIMIT $3 OFFSET $4`, [...values, pageSize, offset],
    );
    return { data: rows.rows.map(mapear), total: Number(count.rows[0]?.total ?? 0) };
  }

  async buscar(hospitalId: string, userId: string): Promise<Usuario | null> {
    const result = await this.pool.query<UsuarioRow>(
      `SELECT ${projection},
              COALESCE(array_agg(us.setor_id::text ORDER BY us.setor_id) FILTER (WHERE us.setor_id IS NOT NULL), ARRAY[]::text[]) AS setor_ids
         FROM public.usuarios u JOIN public.perfis p ON p.id=u.perfil_id
         LEFT JOIN public.usuario_setores us ON us.usuario_id=u.id
        WHERE u.id=$1 AND u.hospital_id=$2 GROUP BY u.id,p.id`, [userId, hospitalId],
    );
    return result.rows[0] ? mapear(result.rows[0]) : null;
  }

  async convidar(hospitalId: string, actorId: string, input: CriarUsuario): Promise<boolean> {
    const token = createInviteToken();
    const convite = await transacao(this.pool, async (client) => {
      const setorIds = input.setorIds ?? [];
      const profileCode = await validarEscopoPerfil(client, hospitalId, input.perfilId, setorIds);
      if (!profileCode) return null;
      const resent = await client.query<{ id: string }>(
        `UPDATE public.usuarios AS u SET perfil_id=$6, nome=$3, senha_hash=$4, atualizado_em=CURRENT_TIMESTAMP
           FROM public.usuarios ator, public.perfis p
          WHERE u.hospital_id=$1 AND lower(u.email)=$5 AND u.ativo=false AND u.senha_hash LIKE 'invite$%'
            AND ator.id=$2 AND ator.hospital_id=$1 AND ator.ativo=true
            AND p.id=$6 AND p.codigo <> 'SUPER_ADMIN'
         RETURNING u.id::text`,
        [hospitalId, actorId, input.nome, token.marker, input.email, input.perfilId],
      );
      let userId = resent.rows[0]?.id;
      const wasResent = Boolean(userId);
      if (!userId) {
        const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.usuarios (perfil_id, hospital_id, nome, email, senha_hash, ativo)
         SELECT p.id, ator.hospital_id, $3, $4, $5, false
           FROM public.perfis p JOIN public.usuarios ator ON ator.id=$2 AND ator.hospital_id=$1 AND ator.ativo=true
          WHERE p.id=$6 AND p.codigo <> 'SUPER_ADMIN'
         RETURNING id::text`,
          [hospitalId, actorId, input.nome, input.email, token.marker, input.perfilId],
        );
        userId = inserted.rows[0]?.id;
      }
      if (!userId) return null;
      await substituirSetoresUsuario(client, userId, setorIds);
      const queryUser = await client.query<UsuarioRow>(
        `SELECT ${projection} FROM public.usuarios u JOIN public.perfis p ON p.id=u.perfil_id
          WHERE u.id=$1 AND u.hospital_id=$2`, [userId, hospitalId],
      );
      const user = queryUser.rows[0];
      if (!user) throw new Error('Usuário recém-criado não foi encontrado na transação.');
      await client.query(
        `INSERT INTO public.eventos_auditoria (ator_usuario_id, hospital_id, acao, entidade, entidade_id, detalhes)
         VALUES ($1,$2,$3,'usuario',$4,'{"campos":["nome","email","perfil_id"]}'::jsonb)`,
        [actorId, hospitalId, wasResent ? 'usuario.convite_reenviado' : 'usuario.convidado', user.id],
      );
      const url = new URL(this.conviteUrlBase);
      // Keep the credential in the fragment so it is not sent in HTTP requests or Referer headers.
      url.hash = new URLSearchParams({ token: token.rawToken }).toString();
      return { email: input.email, nome: input.nome, url: url.toString(), expiresAt: token.expiresAt };
    });
    if (!convite) return false;
    // Email is an external side effect: send only after the pending account and audit record commit.
    // If delivery fails, a retry rotates this pending token and attempts delivery again.
    try { await this.entregarConvite(convite); }
    catch { throw new FalhaEntregaConvite(); }
    return true;
  }

  async atualizar(hospitalId: string, actorId: string, userId: string, input: AtualizarUsuario): Promise<Usuario | null> {
    return transacao(this.pool, async (client) => {
      const result = await client.query<UsuarioRow>(
        `UPDATE public.usuarios u SET nome=COALESCE($4,u.nome), email=COALESCE($5,u.email), atualizado_em=CURRENT_TIMESTAMP
          WHERE u.id=$1 AND u.hospital_id=$2 AND EXISTS (SELECT 1 FROM public.usuarios a WHERE a.id=$3 AND a.hospital_id=$2 AND a.ativo=true)
         RETURNING u.id::text,u.nome,u.email,u.ativo,u.criado_em,u.perfil_id::text AS perfil_id,
                   (SELECT p.codigo FROM public.perfis p WHERE p.id=u.perfil_id) AS perfil_codigo,
                   (SELECT p.nome FROM public.perfis p WHERE p.id=u.perfil_id) AS perfil_nome,u.senha_hash`,
        [userId, hospitalId, actorId, input.nome ?? null, input.email ?? null],
      );
      const updated = result.rows[0];
      if (!updated) return null;
      await client.query(
        `INSERT INTO public.eventos_auditoria (ator_usuario_id,hospital_id,acao,entidade,entidade_id,detalhes)
         VALUES ($1,$2,'usuario.atualizado','usuario',$3,jsonb_build_object('nome_alterado',$4::boolean,'email_alterado',$5::boolean))`,
        [actorId, hospitalId, userId, input.nome !== undefined, input.email !== undefined],
      );
      return mapear(updated);
    });
  }

  async alterarPerfil(hospitalId: string, actorId: string, userId: string, profileId: string, sectorIds: string[] = []): Promise<Usuario | null> {
    return transacao(this.pool, async (client) => {
      const profileCode = await validarEscopoPerfil(client, hospitalId, profileId, sectorIds);
      if (!profileCode) return null;
      const target = await client.query<{ profile_code: string; profile_id: string }>(
        `SELECT p.codigo AS profile_code,p.id::text AS profile_id FROM public.usuarios u JOIN public.perfis p ON p.id=u.perfil_id
          WHERE u.id=$1 AND u.hospital_id=$2 FOR UPDATE OF u`, [userId, hospitalId],
      );
      if (!target.rows[0]) return null;
      if (target.rows[0].profile_code === 'SUPER_ADMIN') {
        throw new UsuarioError(409, 'SUPER_ADMIN_PROTECTED', 'Não é permitido alterar o perfil de uma conta Super Admin.');
      }
      const profileChanged = target.rows[0].profile_id !== profileId;
      const updated = await client.query<UsuarioRow>(
        profileChanged ?
        `UPDATE public.usuarios u SET perfil_id=p.id, atualizado_em=CURRENT_TIMESTAMP
           FROM public.perfis p
          WHERE u.id=$1 AND u.hospital_id=$2 AND p.id=$3 AND p.codigo <> 'SUPER_ADMIN'
            AND EXISTS (SELECT 1 FROM public.usuarios a WHERE a.id=$4 AND a.hospital_id=$2 AND a.ativo=true)
          RETURNING u.id::text,u.nome,u.email,u.ativo,u.criado_em,p.id::text AS perfil_id,
                    p.codigo AS perfil_codigo,p.nome AS perfil_nome,u.senha_hash` :
        `SELECT ${projection} FROM public.usuarios u JOIN public.perfis p ON p.id=u.perfil_id
          WHERE u.id=$1 AND u.hospital_id=$2 AND EXISTS (SELECT 1 FROM public.usuarios a WHERE a.id=$3 AND a.hospital_id=$2 AND a.ativo=true)`,
        profileChanged ? [userId,hospitalId,profileId,actorId] : [userId,hospitalId,actorId],
      );
      if (!updated.rows[0]) return null;
      await substituirSetoresUsuario(client, userId, sectorIds);
      if (profileChanged) await client.query('UPDATE public.sessoes SET revogada_em=CURRENT_TIMESTAMP WHERE usuario_id=$1 AND revogada_em IS NULL', [userId]);
      await client.query(
        `INSERT INTO public.eventos_auditoria (ator_usuario_id,hospital_id,acao,entidade,entidade_id,detalhes)
         VALUES ($1,$2,$3,'usuario',$4,jsonb_build_object('perfil_alterado',$5::boolean,'setores_atualizados',true))`,
        [actorId,hospitalId,profileChanged ? 'usuario.perfil_alterado' : 'usuario.setores_alterados',userId,profileChanged],
      );
      return { ...mapear(updated.rows[0]), setorIds: sectorIds };
    });
  }

  async alterarAtivo(hospitalId: string, actorId: string, userId: string, active: boolean): Promise<Usuario | null> {
    return transacao(this.pool, async (client) => {
      const updated = await client.query<UsuarioRow>(
        `UPDATE public.usuarios u SET ativo=$4, atualizado_em=CURRENT_TIMESTAMP
          WHERE u.id=$1 AND u.hospital_id=$2 AND u.ativo IS DISTINCT FROM $4
            AND EXISTS (SELECT 1 FROM public.usuarios a WHERE a.id=$3 AND a.hospital_id=$2 AND a.ativo=true)
         RETURNING u.id::text,u.nome,u.email,u.ativo,u.criado_em,u.perfil_id::text AS perfil_id,
                   (SELECT p.codigo FROM public.perfis p WHERE p.id=u.perfil_id) AS perfil_codigo,
                   (SELECT p.nome FROM public.perfis p WHERE p.id=u.perfil_id) AS perfil_nome,u.senha_hash`,
        [userId,hospitalId,actorId,active],
      );
      if (!updated.rows[0]) return null;
      if (!active) await client.query('UPDATE public.sessoes SET revogada_em=CURRENT_TIMESTAMP WHERE usuario_id=$1 AND revogada_em IS NULL', [userId]);
      await client.query(
        `INSERT INTO public.eventos_auditoria (ator_usuario_id,hospital_id,acao,entidade,entidade_id,detalhes)
         VALUES ($1,$2,$3,'usuario',$4,'{"campos":["ativo"]}'::jsonb)`,
        [actorId,hospitalId,active ? 'usuario.reativado' : 'usuario.desativado',userId],
      );
      return mapear(updated.rows[0]);
    });
  }

  async aceitarConvite(token: string, senhaHash: string): Promise<boolean> {
    const marker = invitationMarkerFor(token);
    if (!marker) return false;
    return transacao(this.pool, async (client) => {
      // Marker storage and comparison are deliberately exact. The raw token is never persisted.
      const row = await client.query<{ id: string; hospital_id: string }>(
        `UPDATE public.usuarios SET senha_hash=$2, ativo=true, atualizado_em=CURRENT_TIMESTAMP
          WHERE senha_hash=$1 AND ativo=false
         RETURNING id::text,hospital_id::text`, [marker, senhaHash],
      );
      const user = row.rows[0];
      if (!user) return false;
      await client.query(
        `INSERT INTO public.eventos_auditoria (ator_usuario_id,hospital_id,acao,entidade,entidade_id,detalhes)
         VALUES (NULL,$1,'usuario.convite_aceito','usuario',$2,'{"campos":["ativo","senha_definida"]}'::jsonb)`, [user.hospital_id,user.id],
      );
      return true;
    });
  }
}

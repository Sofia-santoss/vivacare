import express from 'express';
import type { Pool, PoolClient } from 'pg';
import { PERMISSIONS } from '../auth/permissions.js';
import { requirePermission, requirePermissionWithSectorScope } from '../auth/routes.js';

const stages = new Set(['GERAL', 'RECEPCAO', 'TRIAGEM', 'ENFERMAGEM', 'MEDICO']);
const answerTypes = new Set(['TEXTO', 'NOTA', 'OPCAO', 'SIM_NAO']);
const idPattern = /^[1-9]\d*$/;

type QuestionInput = {
  surveyId: string;
  text: string;
  stage: string;
  answerType: string;
  required: boolean;
  position: number;
  options: string[];
  notePurpose: 'SATISFACAO_SETORIAL' | null;
  noteMinimum: number | null;
  noteMaximum: number | null;
};

function positiveId(value: unknown): string | null {
  return typeof value === 'string' && idPattern.test(value) ? value : null;
}

function pageFrom(query: express.Request['query']): { page: number; pageSize: number } | null {
  const page = Number(query.page ?? 1);
  const pageSize = Number(query.pageSize ?? 25);
  return Number.isInteger(page) && page > 0 && Number.isInteger(pageSize) && pageSize > 0 && pageSize <= 100
    ? { page, pageSize }
    : null;
}

function questionInput(body: unknown): QuestionInput | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as Record<string, unknown>;
  const surveyId = positiveId(input.pesquisaId);
  const text = typeof input.texto === 'string' ? input.texto.trim() : '';
  const stage = typeof input.etapa === 'string' ? input.etapa : '';
  const answerType = typeof input.tipoResposta === 'string' ? input.tipoResposta : '';
  const position = Number(input.ordem);
  const options = Array.isArray(input.opcoes) ? input.opcoes.map((value) => typeof value === 'string' ? value.trim() : '') : [];
  const notePurpose = input.finalidadeNota === 'SATISFACAO_SETORIAL' ? input.finalidadeNota : null;
  const noteMinimum = input.notaMinima === undefined || input.notaMinima === null || input.notaMinima === '' ? null : Number(input.notaMinima);
  const noteMaximum = input.notaMaxima === undefined || input.notaMaxima === null || input.notaMaxima === '' ? null : Number(input.notaMaxima);
  if (!surveyId || !text || text.length > 2000 || !stages.has(stage) || !answerTypes.has(answerType)
      || typeof input.obrigatoria !== 'boolean' || !Number.isInteger(position) || position < 1 || position > 1000
      || (answerType === 'OPCAO' && (options.length < 2 || options.length > 100 || options.some((value) => !value || value.length > 200) || new Set(options).size !== options.length))
      || (answerType !== 'OPCAO' && options.length > 0)
      || (answerType === 'NOTA' && (notePurpose !== 'SATISFACAO_SETORIAL' || !Number.isInteger(noteMinimum) || !Number.isInteger(noteMaximum) || noteMinimum! < 1 || noteMaximum! > 5 || noteMinimum! >= noteMaximum!))
      || (answerType !== 'NOTA' && (input.finalidadeNota != null || noteMinimum !== null || noteMaximum !== null))) return null;
  return { surveyId, text, stage, answerType, required: input.obrigatoria, position, options, notePurpose, noteMinimum, noteMaximum };
}

function surveyInput(body: unknown): { sectorId: string; title: string; description: string | null } | null {
  if (!body || typeof body !== 'object') return null;
  const input = body as Record<string, unknown>;
  const sectorId = positiveId(input.setorId);
  const title = typeof input.titulo === 'string' ? input.titulo.trim() : '';
  const description = input.descricao == null ? null : typeof input.descricao === 'string' ? input.descricao.trim() : undefined;
  if (!sectorId || !title || title.length > 150 || description === undefined || (description?.length ?? 0) > 5000) return null;
  return { sectorId, title, description };
}

function sectorScope(req: express.Request): string[] | null {
  return req.sectorScope === 'assigned' ? req.auth?.sectorIds ?? [] : null;
}

async function questionSchemaCapabilities(pool: Pool): Promise<{ options: boolean; versioning: boolean; notes: boolean }> {
  const result = await pool.query<{ options: boolean; versioning: boolean; notes: boolean }>(
    `SELECT to_regclass('public.pergunta_opcoes') IS NOT NULL AS options,
            EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perguntas' AND column_name='versao')
            AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perguntas' AND column_name='pergunta_anterior_id') AS versioning,
            EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perguntas' AND column_name='finalidade_nota')
            AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perguntas' AND column_name='nota_minima')
            AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema='public' AND table_name='perguntas' AND column_name='nota_maxima') AS notes`,
  );
  return result.rows[0] ?? { options: false, versioning: false, notes: false };
}

function internalError(res: express.Response, error: unknown, message: string) {
  const pgError = error as { code?: string };
  console.error(pgError.code ? `Gestão de pesquisas: PostgreSQL SQLSTATE ${pgError.code}.` : 'Gestão de pesquisas: falha interna inesperada.');
  if (pgError.code === '42P01' || pgError.code === '42703' || pgError.code === '42501') {
    return res.status(503).json({ error: message });
  }
  return res.status(500).json({ error: message });
}

export function createSurveyManagementRouter(pool: Pool): express.Router {
  const router = express.Router();
  const manageSurveys = requirePermission(pool, PERMISSIONS.surveySettingsManage);
  const readSurveys = requirePermissionWithSectorScope(pool, PERMISSIONS.surveySettingsManage, PERMISSIONS.questionsReadAssigned);
  const readQuestions = requirePermissionWithSectorScope(pool, PERMISSIONS.questionsReadHospital, PERMISSIONS.questionsReadAssigned);
  const createQuestions = requirePermissionWithSectorScope(pool, PERMISSIONS.questionsCreateHospital, PERMISSIONS.questionsCreateAssigned);
  const updateQuestions = requirePermissionWithSectorScope(pool, PERMISSIONS.questionsUpdateHospital, PERMISSIONS.questionsUpdateAssigned);
  const deactivateQuestions = requirePermissionWithSectorScope(pool, PERMISSIONS.questionsDeactivateHospital, PERMISSIONS.questionsDeactivateAssigned);

  router.get('/pesquisas', readSurveys, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const paging = pageFrom(req.query);
    if (!paging) return res.status(400).json({ error: 'Paginação inválida.' });
    try {
      const scope = sectorScope(req);
      const values = [req.auth.hospitalId, scope, paging.pageSize, (paging.page - 1) * paging.pageSize];
      const [rows, count] = await Promise.all([
        pool.query(
          `SELECT p.id::text, p.setor_id::text, s.nome AS setor, p.titulo, p.descricao,
                  p.codigo_publico::text, p.ativa, p.criado_em, p.atualizado_em
             FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
            WHERE s.hospital_id=$1 AND ($2::bigint[] IS NULL OR p.setor_id=ANY($2::bigint[]))
            ORDER BY s.nome,p.titulo,p.id LIMIT $3 OFFSET $4`, values,
        ),
        pool.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM public.pesquisas p
             JOIN public.setores s ON s.id=p.setor_id
            WHERE s.hospital_id=$1 AND ($2::bigint[] IS NULL OR p.setor_id=ANY($2::bigint[]))`, [req.auth.hospitalId, scope],
        ),
      ]);
      const total = Number(count.rows[0]?.total ?? 0);
      return res.json({ data: rows.rows, pagination: { ...paging, total, totalPages: Math.ceil(total / paging.pageSize) } });
    } catch (error) { return internalError(res, error, 'Módulo de pesquisas temporariamente indisponível.'); }
  });

  router.post('/pesquisas', manageSurveys, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const input = surveyInput(req.body);
    if (!input) return res.status(400).json({ error: 'Informe setor, título e descrição válidos.' });
    try {
      const result = await pool.query(
        `INSERT INTO public.pesquisas (setor_id,titulo,descricao,ativa)
         SELECT s.id,$2,$3,false FROM public.setores s
          WHERE s.id=$1 AND s.hospital_id=$4 AND s.ativo=true
         RETURNING id::text, setor_id::text, titulo, descricao, codigo_publico::text, ativa`,
        [input.sectorId, input.title, input.description, req.auth.hospitalId],
      );
      return result.rowCount ? res.status(201).json({ data: result.rows[0] }) : res.status(404).json({ error: 'Setor não encontrado neste hospital.' });
    } catch (error) { return internalError(res, error, 'Módulo de pesquisas temporariamente indisponível.'); }
  });

  router.patch('/pesquisas/:id', manageSurveys, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const id = positiveId(req.params.id), input = surveyInput(req.body);
    if (!id || !input) return res.status(400).json({ error: 'Dados da pesquisa inválidos.' });
    try {
      const result = await pool.query(
        `UPDATE public.pesquisas p SET setor_id=$1,titulo=$2,descricao=$3,atualizado_em=CURRENT_TIMESTAMP
          FROM public.setores s WHERE p.id=$4 AND s.id=$1 AND s.hospital_id=$5 AND s.ativo=true
          RETURNING p.id::text,p.setor_id::text,p.titulo,p.descricao,p.codigo_publico::text,p.ativa`,
        [input.sectorId, input.title, input.description, id, req.auth.hospitalId],
      );
      return result.rowCount ? res.json({ data: result.rows[0] }) : res.status(404).json({ error: 'Pesquisa ou setor não encontrado.' });
    } catch (error) { return internalError(res, error, 'Módulo de pesquisas temporariamente indisponível.'); }
  });

  router.patch('/pesquisas/:id/status', manageSurveys, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const id = positiveId(req.params.id), active = req.body?.ativa;
    if (!id || typeof active !== 'boolean') return res.status(400).json({ error: 'Status inválido.' });
    let client: PoolClient | undefined;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const survey = await client.query<{ setor_id: string }>(
        `SELECT p.setor_id::text FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
          WHERE p.id=$1 AND s.hospital_id=$2 FOR UPDATE OF s`, [id, req.auth.hospitalId],
      );
      if (!survey.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Pesquisa não encontrada.' }); }
      if (active) {
        const conflict = await client.query(
          `SELECT 1 FROM public.pesquisas WHERE setor_id=$1 AND ativa=true AND id<>$2 LIMIT 1`,
          [survey.rows[0]!.setor_id, id],
        );
        if (conflict.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'Já existe uma pesquisa ativa para este setor.' }); }
      }
      await client.query(
        `UPDATE public.pesquisas SET ativa=$1,atualizado_em=CURRENT_TIMESTAMP WHERE id=$2`, [active, id],
      );
      await client.query('COMMIT');
      return res.sendStatus(204);
    } catch (error) {
      await client?.query('ROLLBACK').catch(() => undefined);
      return internalError(res, error, 'Módulo de pesquisas temporariamente indisponível.');
    } finally { client?.release(); }
  });

  router.get('/perguntas/pesquisas', readQuestions, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    try {
      const result = await pool.query(
        `SELECT p.id::text, p.titulo AS nome, p.setor_id::text, s.nome AS setor
           FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
          WHERE s.hospital_id=$1
            AND ($2::bigint[] IS NULL OR p.setor_id=ANY($2::bigint[]))
          ORDER BY s.nome,p.titulo,p.id`,
        [req.auth.hospitalId, sectorScope(req)],
      );
      return res.json({ data: result.rows });
    } catch (error) { return internalError(res, error, 'Módulo de perguntas temporariamente indisponível.'); }
  });

  router.get('/perguntas', readQuestions, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const paging = pageFrom(req.query), surveyId = req.query.pesquisaId ? positiveId(req.query.pesquisaId) : null;
    if (!paging || (req.query.pesquisaId && !surveyId)) return res.status(400).json({ error: 'Filtros inválidos.' });
    try {
      const scope = sectorScope(req);
      const capabilities = await questionSchemaCapabilities(pool);
      const base = `FROM public.perguntas q JOIN public.pesquisas p ON p.id=q.pesquisa_id
                    JOIN public.setores s ON s.id=p.setor_id
                    WHERE s.hospital_id=$1 AND ($2::bigint[] IS NULL OR p.setor_id=ANY($2::bigint[]))
                      AND ($3::bigint IS NULL OR p.id=$3)`;
      const [rows, count] = await Promise.all([
        pool.query(
          `SELECT q.id::text,q.pesquisa_id::text,p.titulo AS pesquisa_titulo,p.setor_id::text,s.nome AS setor,
                  q.texto,q.etapa,q.tipo_resposta,q.obrigatoria,q.ordem,q.ativa,
                  COALESCE(to_jsonb(q)->>'versao','1')::integer AS versao,
                  to_jsonb(q)->>'pergunta_anterior_id' AS pergunta_anterior_id,
                  COALESCE(to_jsonb(q)->>'finalidade_nota','') AS finalidade_nota,
                  NULLIF(to_jsonb(q)->>'nota_minima','')::integer AS nota_minima,
                  NULLIF(to_jsonb(q)->>'nota_maxima','')::integer AS nota_maxima,
                  ${capabilities.options ? "COALESCE((SELECT json_agg(o.valor ORDER BY o.ordem) FROM public.pergunta_opcoes o WHERE o.pergunta_id=q.id AND o.ativa), '[]'::json)" : "'[]'::json"} AS opcoes
             ${base} ORDER BY s.nome,p.titulo,q.ordem,q.id LIMIT $4 OFFSET $5`,
          [req.auth.hospitalId, scope, surveyId, paging.pageSize, (paging.page - 1) * paging.pageSize],
        ),
        pool.query<{ total: string }>(`SELECT count(*)::text AS total ${base}`,
          [req.auth.hospitalId, scope, surveyId]),
      ]);
      const total = Number(count.rows[0]?.total ?? 0);
      return res.json({ data: rows.rows, pagination: { ...paging, total, totalPages: Math.ceil(total / paging.pageSize) } });
    } catch (error) { return internalError(res, error, 'Módulo de perguntas temporariamente indisponível.'); }
  });

  router.post('/perguntas', createQuestions, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const input = questionInput(req.body);
    if (!input) return res.status(400).json({ error: 'Dados da pergunta inválidos.' });
    try {
      const capabilities = await questionSchemaCapabilities(pool);
      if (input.answerType === 'OPCAO' && !capabilities.options) {
        return res.status(409).json({ error: 'Perguntas com opções dependem da proposta de schema para pergunta_opcoes.' });
      }
      if (input.answerType === 'NOTA' && !capabilities.notes) {
        return res.status(409).json({ error: 'Perguntas de nota dependem da migration de escalas e da configuração de finalidade/faixa.' });
      }
      const noteColumns = capabilities.notes ? ',finalidade_nota,nota_minima,nota_maxima' : '';
      const noteValues = capabilities.notes ? ',$9,$10,$11' : '';
      const noteReturning = capabilities.notes ? ',finalidade_nota,nota_minima,nota_maxima' : '';
      const optionsParameter = capabilities.notes ? '$12' : '$9';
      const optionsSql = capabilities.options
        ? `WITH question AS (
             INSERT INTO public.perguntas (pesquisa_id,texto,etapa,tipo_resposta,obrigatoria,ordem${noteColumns})
             SELECT p.id,$2,$3,$4,$5,$6${noteValues} FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
              WHERE p.id=$1 AND s.hospital_id=$7 AND ($8::bigint[] IS NULL OR p.setor_id=ANY($8::bigint[]))
             RETURNING id::text,pesquisa_id::text,texto,etapa,tipo_resposta,obrigatoria,ordem,ativa,
                       COALESCE(to_jsonb(perguntas)->>'versao','1')::integer AS versao,
                       to_jsonb(perguntas)->>'pergunta_anterior_id' AS pergunta_anterior_id${noteReturning}
           ), inserted_options AS (
             INSERT INTO public.pergunta_opcoes(pergunta_id,valor,ordem)
             SELECT q.id::bigint,o.valor,o.ordem::integer FROM question q
             CROSS JOIN unnest(${optionsParameter}::text[]) WITH ORDINALITY AS o(valor,ordem) RETURNING pergunta_id
           ) SELECT q.* FROM question q`
        : `INSERT INTO public.perguntas (pesquisa_id,texto,etapa,tipo_resposta,obrigatoria,ordem${noteColumns})
           SELECT p.id,$2,$3,$4,$5,$6${noteValues} FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
            WHERE p.id=$1 AND s.hospital_id=$7 AND ($8::bigint[] IS NULL OR p.setor_id=ANY($8::bigint[]))
           RETURNING id::text,pesquisa_id::text,texto,etapa,tipo_resposta,obrigatoria,ordem,ativa,1 AS versao,NULL::text AS pergunta_anterior_id${noteReturning}`;
      const baseValues = [input.surveyId,input.text,input.stage,input.answerType,input.required,input.position,req.auth.hospitalId,sectorScope(req)];
      const values = capabilities.notes
        ? [...baseValues, input.notePurpose, input.noteMinimum, input.noteMaximum, ...(capabilities.options ? [input.options] : [])]
        : [...baseValues, ...(capabilities.options ? [input.options] : [])];
      const result = await pool.query(optionsSql, values);
      return result.rowCount ? res.status(201).json({ data: result.rows[0] }) : res.status(404).json({ error: 'Pesquisa não encontrada no escopo autorizado.' });
    } catch (error) { return internalError(res, error, 'Módulo de perguntas temporariamente indisponível.'); }
  });

  router.patch('/perguntas/:id', updateQuestions, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const id = positiveId(req.params.id), input = questionInput(req.body);
    if (!id || !input) return res.status(400).json({ error: 'Dados da pergunta inválidos.' });
    try {
      const capabilities = await questionSchemaCapabilities(pool);
      if (!capabilities.versioning || !capabilities.notes) return res.status(409).json({ error: 'A edição versionada de perguntas depende das estruturas da proposta 010 ainda não instaladas neste banco.' });
      if (input.answerType === 'OPCAO' && !capabilities.options) {
        return res.status(409).json({ error: 'Perguntas com opções dependem da proposta de schema para pergunta_opcoes.' });
      }
      const current = await pool.query<{ tipo_resposta: string; versao: number; pesquisa_id: string }>(
        `SELECT q.tipo_resposta,q.versao,q.pesquisa_id::text FROM public.perguntas q JOIN public.pesquisas p ON p.id=q.pesquisa_id
          JOIN public.setores s ON s.id=p.setor_id
          WHERE q.id=$1 AND q.ativa=true AND s.hospital_id=$2 AND ($3::bigint[] IS NULL OR p.setor_id=ANY($3::bigint[]))`,
        [id,req.auth.hospitalId,sectorScope(req)],
      );
      if (!current.rowCount) return res.status(404).json({ error: 'Pergunta não encontrada no escopo autorizado.' });
      if (input.surveyId !== current.rows[0]!.pesquisa_id) return res.status(400).json({ error: 'A pesquisa da pergunta versionada nao pode ser alterada.' });
      const result = await pool.query(
        `WITH old_question AS (
           SELECT q.id,q.pesquisa_id,q.versao,q.finalidade_nota,q.nota_minima,q.nota_maxima FROM public.perguntas q
           JOIN public.pesquisas p ON p.id=q.pesquisa_id JOIN public.setores s ON s.id=p.setor_id
           WHERE q.id=$7 AND q.ativa=true AND s.hospital_id=$8 AND ($9::bigint[] IS NULL OR p.setor_id=ANY($9::bigint[])) FOR UPDATE OF q
         ), new_question AS (
           INSERT INTO public.perguntas(pesquisa_id,texto,etapa,tipo_resposta,obrigatoria,ordem,ativa,versao,pergunta_anterior_id,finalidade_nota,nota_minima,nota_maxima)
           SELECT previous.pesquisa_id,$2,$3,$4,$5,$6,true,previous.versao+1,previous.id,
                  CASE WHEN $4='NOTA' THEN $11 ELSE NULL END,
                  CASE WHEN $4='NOTA' THEN $12 ELSE NULL END,
                  CASE WHEN $4='NOTA' THEN $13 ELSE NULL END
           FROM old_question previous
           RETURNING id::text,pesquisa_id::text,texto,etapa,tipo_resposta,obrigatoria,ordem,ativa,versao,pergunta_anterior_id::text,finalidade_nota,nota_minima,nota_maxima
         ), inserted_options AS (
           INSERT INTO public.pergunta_opcoes(pergunta_id,valor,ordem)
           SELECT q.id::bigint,o.valor,o.ordem::integer FROM new_question q
           CROSS JOIN unnest($10::text[]) WITH ORDINALITY AS o(valor,ordem) RETURNING pergunta_id
         ), retired AS (
           UPDATE public.perguntas q SET ativa=false FROM old_question previous,new_question fresh WHERE q.id=previous.id RETURNING q.id
         ) SELECT n.* FROM new_question n`,
        [input.surveyId,input.text,input.stage,input.answerType,input.required,input.position,id,req.auth.hospitalId,sectorScope(req),input.options,input.notePurpose,input.noteMinimum,input.noteMaximum],
      );
      return result.rowCount ? res.json({ data: result.rows[0] }) : res.status(404).json({ error: 'Pergunta ou pesquisa não encontrada no escopo autorizado.' });
    } catch (error) { return internalError(res, error, 'Módulo de perguntas temporariamente indisponível.'); }
  });

  router.patch('/perguntas/:id/status', deactivateQuestions, async (req, res) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const id = positiveId(req.params.id), active = req.body?.ativa;
    if (!id || typeof active !== 'boolean') return res.status(400).json({ error: 'Status inválido.' });
    try {
      const result = await pool.query(
        `UPDATE public.perguntas q SET ativa=$1 FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id
          WHERE q.id=$2 AND q.pesquisa_id=p.id AND s.hospital_id=$3
            AND ($4::bigint[] IS NULL OR p.setor_id=ANY($4::bigint[]))
            AND ($1=false OR NOT EXISTS(SELECT 1 FROM public.perguntas child WHERE child.pergunta_anterior_id=q.id)) RETURNING q.id`,
        [active,id,req.auth.hospitalId,sectorScope(req)],
      );
      return result.rowCount ? res.sendStatus(204) : res.status(404).json({ error: 'Pergunta não encontrada no escopo autorizado.' });
    } catch (error) { return internalError(res, error, 'Módulo de perguntas temporariamente indisponível.'); }
  });

  return router;
}

import { createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import { SubmissaoPesquisaError, type ValorResposta } from './submissaoTypes.js';

type PerguntaRascunho = {
  id: string;
  tipo_resposta: 'TEXTO' | 'NOTA' | 'OPCAO' | 'SIM_NAO';
  obrigatoria: boolean;
  finalidade_nota: 'NPS_GERAL' | 'SATISFACAO_SETORIAL' | null;
  nota_minima: number | null;
  nota_maxima: number | null;
  opcoes: string[];
};

const hash = (token: string) => createHash('sha256').update(token, 'utf8').digest('hex');

function validarToken(token: unknown): string {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    throw new SubmissaoPesquisaError(400, 'INVALID_DRAFT_TOKEN', 'Token de rascunho inválido.');
  }
  return token;
}

function validarValor(question: PerguntaRascunho, value: unknown): ValorResposta {
  if (typeof value === 'string') {
    if (value.length > 4000) throw new SubmissaoPesquisaError(400, 'INVALID_ANSWER', 'A resposta excede o limite permitido.');
    if (question.tipo_resposta === 'TEXTO' && (!question.obrigatoria || value.trim())) return value;
    if (question.tipo_resposta === 'OPCAO' && question.opcoes.includes(value)) return value;
  }
  if (typeof value === 'number' && Number.isInteger(value)
    && question.tipo_resposta === 'NOTA'
    && question.nota_minima !== null && question.nota_maxima !== null
    && value >= question.nota_minima && value <= question.nota_maxima) return value;
  if (typeof value === 'boolean' && question.tipo_resposta === 'SIM_NAO') return value;
  if (question.tipo_resposta === 'NOTA' && question.finalidade_nota !== null
    && question.nota_minima === null && question.nota_maxima === null) {
    throw new SubmissaoPesquisaError(503, 'QUESTION_SCALE_UNCONFIGURED', 'A escala desta pergunta ainda não está configurada.');
  }
  if (question.tipo_resposta === 'OPCAO' && question.opcoes.length < 2) {
    throw new SubmissaoPesquisaError(503, 'QUESTION_OPTIONS_UNCONFIGURED', 'As alternativas desta pergunta ainda não estão configuradas.');
  }
  throw new SubmissaoPesquisaError(400, 'ANSWER_TYPE_MISMATCH', 'A resposta não corresponde ao tipo configurado para a pergunta.');
}

export class RascunhoPesquisaRepository {
  constructor(private readonly pool: Pool) {}

  async criar(codigo: string): Promise<string> {
    const survey = await this.pool.query<{ id: string }>(
      "SELECT p.id::text FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id AND s.ativo=true JOIN public.hospitais h ON h.id=s.hospital_id AND h.ativo=true WHERE p.codigo_publico=$1 AND p.ativa=true",
      [codigo],
    );
    const surveyId = survey.rows[0]?.id;
    if (!surveyId) throw new SubmissaoPesquisaError(404, 'SURVEY_NOT_FOUND', 'Pesquisa não encontrada ou inativa.');
    const token = randomBytes(32).toString('base64url');
    await this.pool.query(
      "INSERT INTO public.rascunhos_pesquisa(token_hash,pesquisa_id,expira_em) VALUES($1,$2,CURRENT_TIMESTAMP + INTERVAL '24 hours')",
      [hash(token), surveyId],
    );
    return token;
  }

  async salvarResposta(codigo: string, tokenValue: unknown, perguntaId: string, value: unknown): Promise<void> {
    const token = validarToken(tokenValue);
    const survey = await this.pool.query<{ id: string }>(
      "SELECT p.id::text FROM public.pesquisas p JOIN public.setores s ON s.id=p.setor_id WHERE p.codigo_publico=$1 AND p.ativa=true AND s.ativo=true",
      [codigo],
    );
    const surveyId = survey.rows[0]?.id;
    if (!surveyId) throw new SubmissaoPesquisaError(404, 'SURVEY_NOT_FOUND', 'Pesquisa não encontrada ou inativa.');

    const draft = await this.pool.query(
      'SELECT 1 FROM public.rascunhos_pesquisa WHERE token_hash=$1 AND pesquisa_id=$2 AND expira_em>CURRENT_TIMESTAMP',
      [hash(token), surveyId],
    );
    if (!draft.rowCount) throw new SubmissaoPesquisaError(404, 'DRAFT_NOT_FOUND', 'Rascunho expirado ou não encontrado.');

    if (value === null) {
      await this.pool.query(
        "UPDATE public.rascunhos_pesquisa SET respostas=respostas - $3::text, atualizado_em=CURRENT_TIMESTAMP WHERE token_hash=$1 AND pesquisa_id=$2 AND expira_em>CURRENT_TIMESTAMP",
        [hash(token), surveyId, perguntaId],
      );
      return;
    }

    const questionResult = await this.pool.query<PerguntaRascunho>(
      "SELECT q.id::text,q.tipo_resposta,q.obrigatoria,q.finalidade_nota,q.nota_minima,q.nota_maxima,COALESCE((SELECT array_agg(o.valor ORDER BY o.ordem) FROM public.pergunta_opcoes o WHERE o.pergunta_id=q.id AND o.ativa),'{}'::text[]) AS opcoes FROM public.perguntas q WHERE q.id=$1 AND q.pesquisa_id=$2 AND q.ativa=true AND q.finalidade_nota IS DISTINCT FROM 'NPS_GERAL'",
      [perguntaId, surveyId],
    );
    const question = questionResult.rows[0];
    if (!question) throw new SubmissaoPesquisaError(400, 'INVALID_QUESTION', 'Pergunta inválida para esta pesquisa.');
    const answer = validarValor(question, value);
    const saved = await this.pool.query(
      "UPDATE public.rascunhos_pesquisa SET respostas=jsonb_set(respostas,ARRAY[$3::text],$4::jsonb,true),atualizado_em=CURRENT_TIMESTAMP WHERE token_hash=$1 AND pesquisa_id=$2 AND expira_em>CURRENT_TIMESTAMP",
      [hash(token), surveyId, perguntaId, JSON.stringify(answer)],
    );
    if (!saved.rowCount) throw new SubmissaoPesquisaError(404, 'DRAFT_NOT_FOUND', 'Rascunho expirado ou não encontrado.');
  }

  async excluir(codigo: string, tokenValue: unknown): Promise<void> {
    const token = validarToken(tokenValue);
    await this.pool.query(
      'DELETE FROM public.rascunhos_pesquisa d USING public.pesquisas p WHERE d.pesquisa_id=p.id AND p.codigo_publico=$1 AND d.token_hash=$2',
      [codigo, hash(token)],
    );
  }
}
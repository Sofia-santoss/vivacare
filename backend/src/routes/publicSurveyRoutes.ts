import { Router } from 'express';
import { pool } from '../db/pool.js';
import { filtroPesquisaPublica } from './publicSurveyCode.js';

interface PesquisaPublicaRow {
  id: string;
  publicCode: string;
  title: string;
  description: string | null;
  sectorName: string;
  questionId: string | null;
  questionText: string | null;
  stage: 'GERAL' | 'RECEPCAO' | 'TRIAGEM' | 'ENFERMAGEM' | 'MEDICO' | null;
  answerType: 'TEXTO' | 'NOTA' | 'OPCAO' | 'SIM_NAO' | null;
  required: boolean | null;
  position: number | null;
  options: string[] | null;
  minRating: number | null;
  maxRating: number | null;
}
export const publicSurveyRouter = Router();

publicSurveyRouter.get('/pesquisas/:codigo', async (req, res) => {
  const { codigo } = req.params;
  const filtroPublico = filtroPesquisaPublica(codigo);
  if (!filtroPublico) {
    return res.status(400).json({ code: 'INVALID_PUBLIC_CODE', message: 'A URL pública da pesquisa é inválida.' });
  }

  try {
    const capabilities = await pool.query<{ options: boolean }>(
      "SELECT to_regclass('public.pergunta_opcoes') IS NOT NULL AS options",
    );
    const optionsSelect = capabilities.rows[0]?.options
      ? `COALESCE((SELECT json_agg(o.valor ORDER BY o.ordem) FROM public.pergunta_opcoes o WHERE o.pergunta_id=q.id AND o.ativa), '[]'::json)`
      : `'[]'::json`;
    const resultado = await pool.query<PesquisaPublicaRow>(
      `
        SELECT
          p.id::text AS "id",
          p.codigo_publico::text AS "publicCode",
          p.titulo AS "title",
          p.descricao AS "description",
          s.nome AS "sectorName",
          q.id::text AS "questionId",
          q.texto AS "questionText",
          q.etapa AS "stage",
          q.tipo_resposta AS "answerType",
          q.obrigatoria AS "required",
          q.ordem AS "position",
          NULLIF(to_jsonb(q)->>'nota_minima','')::integer AS "minRating",
          NULLIF(to_jsonb(q)->>'nota_maxima','')::integer AS "maxRating",
          ${optionsSelect} AS "options"
        FROM public.pesquisas p
        JOIN public.setores s
          ON s.id = p.setor_id AND s.ativo = true
        JOIN public.hospitais h
          ON h.id = s.hospital_id AND h.ativo = true
        LEFT JOIN public.perguntas q
          ON q.pesquisa_id = p.id AND q.ativa = true AND to_jsonb(q)->>'finalidade_nota' IS DISTINCT FROM 'NPS_GERAL'
        WHERE ${filtroPublico.condition} AND p.ativa = true
        ORDER BY q.ordem NULLS LAST, q.id NULLS LAST
      `,
      [filtroPublico.value],
    );

    if (resultado.rows.length === 0) {
      return res.status(404).json({
        code: 'PUBLIC_SURVEY_NOT_FOUND',
        message: 'Não foi encontrada uma pesquisa ativa para este código.',
      });
    }

    if (new Set(resultado.rows.map((linha) => linha.id)).size > 1) {
      return res.status(409).json({ code: 'PUBLIC_SURVEY_AMBIGUOUS', message: 'Há mais de uma pesquisa ativa para este setor.' });
    }

    const pesquisa = resultado.rows[0]!;
    const questionRows = resultado.rows.filter((linha) => linha.questionId !== null);
    const incompleteConfiguration = questionRows.some((linha) =>
      (linha.answerType === 'NOTA' && (linha.minRating === null || linha.maxRating === null))
      || (linha.answerType === 'OPCAO' && (linha.options?.length ?? 0) < 2));
    if (incompleteConfiguration) {
      return res.status(503).json({
        code: 'PUBLIC_SURVEY_CONFIGURATION_UNAVAILABLE',
        message: 'A configuração da pesquisa precisa ser concluída antes de receber respostas.',
      });
    }
    const questions = resultado.rows
      .filter((linha) => linha.questionId !== null)
      .map((linha) => ({
        id: linha.questionId!,
        text: linha.questionText!,
        stage: linha.stage!,
        answerType: linha.answerType!,
        required: linha.required!,
        position: linha.position!,
        options: linha.options ?? [],
        minRating: linha.minRating ?? undefined,
        maxRating: linha.maxRating ?? undefined,
      }));

    return res.status(200).json({
      id: pesquisa.id,
      publicCode: pesquisa.publicCode,
      title: pesquisa.title,
      description: pesquisa.description,
      sectorName: pesquisa.sectorName,
      questions,
    }); 
   } catch (error) {
    const pgError = error as {
      code?: string;
      message?: string;
      schema?: string;
      table?: string;
      column?: string;
      constraint?: string;
    };

    const diagnosticMessage = ['42501', '42P01', '42703'].includes(pgError.code ?? '') ? pgError.message : undefined;
    console.error('[VivaCare][pesquisa-publica] Erro PostgreSQL:', {
      code: pgError.code,
      message: diagnosticMessage,
      schema: pgError.schema,
      table: pgError.table,
      column: pgError.column,
      constraint: pgError.constraint,
    });
    return res.status(503).json({
      code: 'PUBLIC_SURVEY_UNAVAILABLE',
      message: 'Não foi possível carregar a pesquisa agora. Tente novamente.',
    });
  }
});

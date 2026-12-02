import express from 'express';
import type { Pool } from 'pg';
import { createSubmissaoPesquisaController, submissaoPesquisaErrorHandler } from './submissaoController.js';
import { SubmissaoPesquisaError } from './submissaoTypes.js';
import { RascunhoPesquisaRepository } from './rascunhoRepository.js';
import { SubmissaoPesquisaRepository } from './submissaoRepository.js';
import { validarCodigoPublico } from './submissaoValidacao.js';

export function createSubmissaoPesquisaRouter(pool: Pool, fingerprintSecret: Buffer): express.Router {
  const router = express.Router();
  const drafts = new RascunhoPesquisaRepository(pool);

  router.post('/:codigo/rascunhos', async (req, res, next) => {
    try {
      const codigo = validarCodigoPublico(req.params.codigo);
      const token = await drafts.criar(codigo);
      return res.status(201).json({ data: { token } });
    } catch (error) { return next(error); }
  });

  router.put('/:codigo/rascunhos/:perguntaId', async (req, res, next) => {
    try {
      const codigo = validarCodigoPublico(req.params.codigo);
      const perguntaId = req.params.perguntaId;
      if (!/^[1-9]\d{0,18}$/.test(perguntaId)) throw new SubmissaoPesquisaError(400, 'INVALID_QUESTION', 'Pergunta inválida.');
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length !== 1 || !Object.hasOwn(req.body, 'value')) {
        throw new SubmissaoPesquisaError(400, 'INVALID_ANSWER', 'Envie somente o valor da resposta.');
      }
      const value: unknown = req.body.value;
      if (value !== null && !(typeof value === 'string' && value.length <= 4000)
        && !(typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10)
        && typeof value !== 'boolean') {
        throw new SubmissaoPesquisaError(400, 'INVALID_ANSWER', 'Valor de resposta inválido.');
      }
      await drafts.salvarResposta(codigo, req.get('X-Survey-Draft-Token'), perguntaId, value);
      return res.sendStatus(204);
    } catch (error) { return next(error); }
  });

  router.post('/:codigo/respostas', createSubmissaoPesquisaController(
    new SubmissaoPesquisaRepository(pool, fingerprintSecret),
    drafts,
  ));
  router.use(submissaoPesquisaErrorHandler);
  return router;
}
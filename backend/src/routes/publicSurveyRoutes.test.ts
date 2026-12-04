import express from 'express';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock('../db/pool.js', () => ({ pool: { query } }));

import { publicSurveyRouter } from './publicSurveyRoutes.js';

const app = express();
app.use('/api/public', publicSurveyRouter);

describe('link público de pesquisa por setor', () => {
  beforeEach(() => query.mockReset());

  it('carrega pesquisa ativa pelo slug do setor e devolve o código canônico para responder', async () => {
    query.mockResolvedValueOnce({ rows: [{ options: false }] });
    query.mockResolvedValueOnce({ rows: [{
      id: '18',
      publicCode: '2fd921e4-8258-4ce0-a8d0-685d3915dc6c',
      title: 'Pesquisa da recepção',
      description: null,
      sectorName: 'Recepção',
      questionId: '22',
      questionText: 'Como foi o atendimento?',
      stage: 'RECEPCAO',
      answerType: 'NOTA',
      required: true,
      position: 1,
      options: [],
      minRating: 1,
      maxRating: 5,
    }] });

    const response = await request(app).get('/api/public/pesquisas/recepcao');

    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      id: '18',
      publicCode: '2fd921e4-8258-4ce0-a8d0-685d3915dc6c',
      sectorName: 'Recepção',
      questions: [{ id: '22', stage: 'RECEPCAO' }],
    });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('regexp_replace'), ['recepcao']);
    const dataQuery = query.mock.calls.find(([sql]) => String(sql).includes('regexp_replace'))?.[0] as string;
    expect(dataQuery).not.toContain('public.pergunta_opcoes');
    expect(dataQuery).toContain("to_jsonb(q)->>'finalidade_nota'");
  });

  it('também aceita o UUID canônico do link e usa comparação tipada', async () => {
    query.mockResolvedValueOnce({ rows: [{ options: false }] });
    query.mockResolvedValueOnce({ rows: [{
      id: '18', publicCode: '2fd921e4-8258-4ce0-a8d0-685d3915dc6c',
      title: 'Pesquisa da recepção', description: null, sectorName: 'Recepção',
      questionId: null, questionText: null, stage: null, answerType: null,
      required: null, position: null,
    }] });

    const response = await request(app).get('/api/public/pesquisas/2fd921e4-8258-4ce0-a8d0-685d3915dc6c');

    expect(response.status).toBe(200);
    expect(response.body.questions).toEqual([]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('p.codigo_publico = $1::uuid'), [
      '2fd921e4-8258-4ce0-a8d0-685d3915dc6c',
    ]);
  });

  it('rejeita um código inválido sem consultar o banco', async () => {
    const response = await request(app).get('/api/public/pesquisas/recepcao%2Fadmin');

    expect(response.status).toBe(400);
    expect(response.body.code).toBe('INVALID_PUBLIC_CODE');
    expect(query).not.toHaveBeenCalled();
  });

  it('não libera uma pesquisa ativa com configuração de nota incompleta', async () => {
    query.mockResolvedValueOnce({ rows: [{ options: false }] });
    query.mockResolvedValueOnce({ rows: [{
      id: '18', publicCode: '2fd921e4-8258-4ce0-a8d0-685d3915dc6c', title: 'Pesquisa', description: null,
      sectorName: 'Recepção', questionId: '22', questionText: 'Avalie', stage: 'GERAL', answerType: 'NOTA',
      required: true, position: 1, options: [], minRating: null, maxRating: null,
    }] });
    const response = await request(app).get('/api/public/pesquisas/recepcao');
    expect(response.status).toBe(503);
    expect(response.body.code).toBe('PUBLIC_SURVEY_CONFIGURATION_UNAVAILABLE');
  });

});

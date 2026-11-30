import express from 'express';
import type { Pool } from 'pg';
import { PERMISSIONS } from '../auth/permissions.js';
import { requirePermissionWithSectorScope } from '../auth/routes.js';

type IndicatorRow = {
  setor_id: string;
  setor: string;
  data_resposta: string;
  turno_id: string | null;
  turno: string | null;
  total_respostas: string;
  total_promotores: string;
  total_neutros: string;
  total_detratores: string;
  nps: string;
};
type SatisfactionRow = {
  setor_id: string;
  setor: string;
  data_resposta: string;
  turno_id: string | null;
  turno: string | null;
  total_respostas: string;
  total_avaliacoes_satisfacao: string;
  media_satisfacao: string;
};
type TeamIndicatorRow = IndicatorRow & { equipe_id: string; equipe: string };

function pagination(query: express.Request['query']) {
  const page = Number(query.page ?? 1);
  const pageSize = Number(query.pageSize ?? 50);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) return null;
  return { page, pageSize, offset: (page - 1) * pageSize };
}

export function createIndicadoresRouter(pool: Pool): express.Router {
  const router = express.Router();
  const readIndicators = requirePermissionWithSectorScope(
    pool,
    PERMISSIONS.indicatorsReadHospital,
    PERMISSIONS.indicatorsReadAssigned,
  );
  router.get('/', readIndicators, async (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const paging = pagination(req.query);
    if (!paging) {
      return res.status(400).json({ error: 'Paginação inválida.' });
    }
    const sectorIds = req.sectorScope === 'assigned' ? req.auth.sectorIds : null;
    try {
      const [result, count] = await Promise.all([
        pool.query<IndicatorRow>(
        `SELECT setor_id::text, setor, data_resposta::text, turno_id::text, turno,
                total_respostas::text, total_promotores::text, total_neutros::text,
                total_detratores::text, nps::text
           FROM public.vw_indicadores_nps_setor_dia_turno
          WHERE hospital_id=$1 AND total_respostas >= 3
            AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))
          ORDER BY data_resposta DESC, setor, turno
          LIMIT $3 OFFSET $4`,
        [req.auth.hospitalId, sectorIds, paging.pageSize, paging.offset],
        ),
        pool.query<{ total: string }>(
          `SELECT count(*)::text AS total
             FROM public.vw_indicadores_nps_setor_dia_turno
            WHERE hospital_id=$1 AND total_respostas >= 3
              AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))`,
          [req.auth.hospitalId, sectorIds],
        ),
      ]);
      const total = Number(count.rows[0]?.total ?? 0);
      return res.status(200).json({ data: result.rows, pagination: { page: paging.page, pageSize: paging.pageSize, total, totalPages: Math.max(1, Math.ceil(total / paging.pageSize)) } });
    } catch (error) { return next(error); }
  });

  router.get('/satisfacao', readIndicators, async (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const paging = pagination(req.query);
    if (!paging) return res.status(400).json({ error: 'Paginação inválida.' });
    const sectorIds = req.sectorScope === 'assigned' ? req.auth.sectorIds : null;
    try {
      const [result, count] = await Promise.all([
        pool.query<SatisfactionRow>(
          `SELECT setor_id::text,setor,data_resposta::text,turno_id::text,turno,
                  total_respostas::text,total_avaliacoes_satisfacao::text,media_satisfacao::text
             FROM public.vw_indicadores_satisfacao_setor_dia_turno
            WHERE hospital_id=$1 AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))
            ORDER BY data_resposta DESC,setor,turno LIMIT $3 OFFSET $4`,
          [req.auth.hospitalId, sectorIds, paging.pageSize, paging.offset],
        ),
        pool.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM public.vw_indicadores_satisfacao_setor_dia_turno
            WHERE hospital_id=$1 AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))`,
          [req.auth.hospitalId, sectorIds],
        ),
      ]);
      const total = Number(count.rows[0]?.total ?? 0);
      return res.json({ data: result.rows, pagination: { page: paging.page, pageSize: paging.pageSize, total, totalPages: Math.max(1, Math.ceil(total / paging.pageSize)) } });
    } catch (error) { return next(error); }
  });

  router.get('/equipes', readIndicators, async (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const paging = pagination(req.query);
    if (!paging) return res.status(400).json({ error: 'Paginação inválida.' });
    const sectorIds = req.sectorScope === 'assigned' ? req.auth.sectorIds : null;
    try {
      const [result, count] = await Promise.all([
        pool.query<TeamIndicatorRow>(
          `SELECT setor_id::text,setor,equipe_id::text,equipe,data_resposta::text,turno_id::text,turno,
                  total_respostas::text,total_promotores::text,total_neutros::text,total_detratores::text,nps::text
             FROM public.vw_indicadores_nps_equipe_dia_turno
            WHERE hospital_id=$1 AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))
            ORDER BY data_resposta DESC,setor,equipe,turno LIMIT $3 OFFSET $4`,
          [req.auth.hospitalId, sectorIds, paging.pageSize, paging.offset],
        ),
        pool.query<{ total: string }>(
          `SELECT count(*)::text AS total FROM public.vw_indicadores_nps_equipe_dia_turno
            WHERE hospital_id=$1 AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))`,
          [req.auth.hospitalId, sectorIds],
        ),
      ]);
      const total = Number(count.rows[0]?.total ?? 0);
      return res.json({ data: result.rows, pagination: { page: paging.page, pageSize: paging.pageSize, total, totalPages: Math.max(1, Math.ceil(total / paging.pageSize)) } });
    } catch (error) { return next(error); }
  });

  router.get('/ouvidoria', readIndicators, async (req, res, next) => {
    if (!req.auth) return res.status(401).json({ error: 'Autenticação necessária.' });
    const sectorIds = req.sectorScope === 'assigned' ? req.auth.sectorIds : null;
    try {
      const result = await pool.query<{ abertos: string }>(
        `SELECT count(*) FILTER (WHERE status NOT IN ('CONCLUIDA','ARQUIVADA'))::text AS abertos
           FROM public.manifestacoes
          WHERE hospital_id=$1 AND ($2::bigint[] IS NULL OR setor_id=ANY($2::bigint[]))`,
        [req.auth.hospitalId, sectorIds],
      );
      const open = Number(result.rows[0]?.abertos ?? 0);
      return res.json({ openManifestations: open === 0 || open >= 3 ? open : null, suppressed: open > 0 && open < 3 });
    } catch (error) { return next(error); }
  });
  return router;
}

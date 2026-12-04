import assert from 'node:assert/strict';
import test from 'node:test';
import { createOrConfirmSchedule } from './managementSchedule.js';

const schedule = { setorId: '2', equipeId: '3', turnoId: '4', data: '2026-11-12' };

test('não repete POST após timeout e confirma a escala salva pela listagem filtrada', async () => {
  const timeout = Object.assign(new Error('timeout'), { code: 'REQUEST_TIMEOUT' });
  let createCalls = 0;
  let lookupCalls = 0;
  const result = await createOrConfirmSchedule(
    async () => { createCalls += 1; throw timeout; },
    async () => { lookupCalls += 1; return [{ id: '21', ...schedule }]; },
    schedule,
  );
  assert.equal(result, 'already-exists');
  assert.equal(createCalls, 1);
  assert.equal(lookupCalls, 1);
});

test('preserva o erro quando o registro não aparece na reconciliação', async () => {
  const timeout = Object.assign(new Error('timeout'), { code: 'REQUEST_TIMEOUT' });
  await assert.rejects(
    createOrConfirmSchedule(async () => { throw timeout; }, async () => [], schedule),
    (error) => error === timeout,
  );
});

test('não mascara erros não ambíguos do servidor', async () => {
  const failure = Object.assign(new Error('permissão negada'), { code: 'HTTP_ERROR' });
  let lookupCalled = false;
  await assert.rejects(
    createOrConfirmSchedule(async () => { throw failure; }, async () => { lookupCalled = true; return []; }, schedule),
    (error) => error === failure,
  );
  assert.equal(lookupCalled, false);
});

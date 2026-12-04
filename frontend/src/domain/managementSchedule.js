const retryableAmbiguity = new Set(['NETWORK_ERROR', 'REQUEST_TIMEOUT', 'SCHEDULE_CONFLICT']);

function sameSchedule(record, expected) {
  return String(record.setorId) === expected.setorId
    && String(record.equipeId) === expected.equipeId
    && String(record.turnoId) === expected.turnoId
    && String(record.data).slice(0, 10) === expected.data;
}

/** Confirms a timed-out or duplicate schedule request through the read-only list endpoint. */
export async function createOrConfirmSchedule(create, lookup, expected) {
  try {
    await create();
    return 'created';
  } catch (error) {
    if (!retryableAmbiguity.has(error?.code)) throw error;
    try {
      const records = await lookup();
      if (records.some((record) => sameSchedule(record, expected))) return 'already-exists';
    } catch {
      // Keep the original create error when reconciliation is unavailable.
    }
    throw error;
  }
}

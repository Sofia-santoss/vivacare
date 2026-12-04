type ScheduleIdentity = { setorId: string; equipeId: string; turnoId: string; data: string };
type ExistingSchedule = ScheduleIdentity & Record<string, unknown>;

export function createOrConfirmSchedule(
  create: () => Promise<unknown>,
  lookup: () => Promise<readonly ExistingSchedule[]>,
  expected: ScheduleIdentity,
): Promise<'created' | 'already-exists'>;

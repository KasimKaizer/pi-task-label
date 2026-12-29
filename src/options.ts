export type Environment = Readonly<Record<string, string | undefined>>;

export const DEFAULT_TITLE_INTERVAL = 10;
export const MAX_TITLE_INTERVAL = 10_000;

export function readTitleInterval(
  environment: Environment = process.env,
): number {
  const raw = environment["PI_TASK_LABEL_INTERVAL"];
  if (raw === undefined) {
    return DEFAULT_TITLE_INTERVAL;
  }
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) {
    return DEFAULT_TITLE_INTERVAL;
  }
  const value = Number(trimmed);
  return !Number.isSafeInteger(value) || value > MAX_TITLE_INTERVAL
    ? DEFAULT_TITLE_INTERVAL
    : value;
}

export function isDueTurn(turnIndex: number, interval: number): boolean {
  if (!Number.isSafeInteger(turnIndex) || turnIndex < 0) {
    return false;
  }
  if (turnIndex === 0) {
    return true;
  }
  if (!Number.isSafeInteger(interval) || interval < 1) {
    return false;
  }
  return turnIndex % interval === 0;
}

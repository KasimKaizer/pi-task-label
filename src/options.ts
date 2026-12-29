export type Environment = Readonly<Record<string, string | undefined>>;

export const DEFAULT_TITLE_PREFIX = "";
export const DEFAULT_TITLE_INTERVAL = 10;
export const MAX_TITLE_INTERVAL = 10_000;

export function parseTitleInterval(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value <= MAX_TITLE_INTERVAL
    ? value
    : undefined;
}

export function isValidTitleInterval(value: number): boolean {
  return (
    Number.isSafeInteger(value) && value >= 1 && value <= MAX_TITLE_INTERVAL
  );
}

export function readTitlePrefix(
  environment: Environment = process.env,
): string {
  return environment["PI_TASK_LABEL_PREFIX"] ?? DEFAULT_TITLE_PREFIX;
}

export function readTitleInterval(
  environment: Environment = process.env,
): number {
  const raw = environment["PI_TASK_LABEL_INTERVAL"];
  return raw === undefined
    ? DEFAULT_TITLE_INTERVAL
    : (parseTitleInterval(raw) ?? DEFAULT_TITLE_INTERVAL);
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

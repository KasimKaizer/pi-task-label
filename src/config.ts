import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
  DEFAULT_TITLE_INTERVAL,
  DEFAULT_TITLE_PREFIX,
  isValidTitleInterval,
  parseTitleInterval,
  type Environment,
} from "./options";

export const CONFIG_FILE_NAME = "pi-task-label.json";

export interface TaskLabelConfig {
  interval?: number;
  prefix?: string;
}

export interface TaskLabelSettings {
  interval: number;
  prefix: string;
}

export interface ResolveTaskLabelSettingsInput {
  config?: TaskLabelConfig;
  environment?: Environment;
  interval?: number;
  prefix?: string;
}

export function defaultTaskLabelConfigPath(): string {
  return path.join(getAgentDir(), "extensions", CONFIG_FILE_NAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function parseTaskLabelConfig(value: unknown): TaskLabelConfig {
  if (!isRecord(value)) {
    return {};
  }
  const config: TaskLabelConfig = {};
  const prefix = value["prefix"];
  if (typeof prefix === "string") {
    config.prefix = prefix;
  }
  const interval = value["interval"];
  if (typeof interval === "number" && isValidTitleInterval(interval)) {
    config.interval = interval;
  }
  return config;
}

function isMissingFile(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === "ENOENT"
  );
}

export function loadTaskLabelConfig(
  filePath: string | undefined,
): TaskLabelConfig {
  if (filePath === undefined) {
    return {};
  }
  let text: string;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error: unknown) {
    if (!isMissingFile(error)) {
      console.error("[task-label] config read failed:", error);
    }
    return {};
  }
  try {
    const UTF8_BOM = String.fromCodePoint(65_279);
    const withoutBom = text.startsWith(UTF8_BOM) ? text.slice(1) : text;
    const parsed: unknown = JSON.parse(withoutBom);
    return parseTaskLabelConfig(parsed);
  } catch (error: unknown) {
    console.error("[task-label] config parse failed:", error);
    return {};
  }
}

export function normalizeTaskLabelConfig(
  config: TaskLabelConfig,
): TaskLabelConfig {
  const normalized: TaskLabelConfig = {};
  if (
    typeof config.prefix === "string" &&
    config.prefix !== DEFAULT_TITLE_PREFIX
  ) {
    normalized.prefix = config.prefix;
  }
  if (
    config.interval !== undefined &&
    config.interval !== DEFAULT_TITLE_INTERVAL &&
    isValidTitleInterval(config.interval)
  ) {
    normalized.interval = config.interval;
  }
  return normalized;
}

export function serializeTaskLabelConfig(config: TaskLabelConfig): string {
  return JSON.stringify(normalizeTaskLabelConfig(config), undefined, 2) + "\n";
}

export function saveTaskLabelConfig(
  filePath: string,
  config: TaskLabelConfig,
): void {
  const directory = path.dirname(filePath);
  mkdirSync(directory, { recursive: true });
  const temporaryPath = path.join(
    directory,
    `.${path.basename(filePath)}.${String(process.pid)}.${randomUUID()}.tmp`,
  );
  try {
    writeFileSync(temporaryPath, serializeTaskLabelConfig(config), "utf8");
    renameSync(temporaryPath, filePath);
  } catch (error: unknown) {
    rmSync(temporaryPath, { force: true });
    throw error;
  }
}

export function resolveTaskLabelSettings(
  input: ResolveTaskLabelSettingsInput = {},
): TaskLabelSettings {
  const config = input.config ?? {};
  const environment = input.environment ?? {};
  const environmentPrefix = environment["PI_TASK_LABEL_PREFIX"];
  let prefix = environmentPrefix ?? config.prefix ?? DEFAULT_TITLE_PREFIX;
  if (input.prefix !== undefined) {
    prefix = input.prefix;
  }

  const configInterval = config.interval;
  let interval =
    configInterval !== undefined && isValidTitleInterval(configInterval)
      ? configInterval
      : DEFAULT_TITLE_INTERVAL;
  const environmentInterval = environment["PI_TASK_LABEL_INTERVAL"];
  if (environmentInterval !== undefined) {
    const parsed = parseTitleInterval(environmentInterval);
    if (parsed !== undefined) {
      interval = parsed;
    }
  }
  if (input.interval !== undefined && isValidTitleInterval(input.interval)) {
    interval = input.interval;
  }

  return { interval, prefix };
}

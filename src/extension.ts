import { randomUUID } from "node:crypto";
import type { Api, Model } from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  SYSTEM_PROMPT,
  buildTitlePrompt,
  buildTranscript,
  extractAssistantText,
  formatTitle,
  normalizeTitle,
} from "./label";
import {
  defaultTaskLabelConfigPath,
  loadTaskLabelConfig,
  normalizeTaskLabelConfig,
  resolveTaskLabelSettings,
  saveTaskLabelConfig,
  type TaskLabelSettings,
} from "./config";
import { isDueTurn, parseTitleInterval, type Environment } from "./options";
import { registerTaskLabelCommand, type TaskLabelSettingKey } from "./panel";
import { applyTitle, canUpdateTitle, getTitleCommandError } from "./rename";

export const TITLE_TIMEOUT_MS = 45_000;

export interface TaskLabelOptions {
  configPath?: string;
  env?: Environment;
  interval?: number;
  persistSettings?: boolean;
  prefix?: string;
  titleTimeoutMs?: number;
}

function hasSessionName(pi: ExtensionAPI): boolean {
  const name = pi.getSessionName();
  return name !== undefined && name.length > 0;
}

async function generateTitle(
  pi: ExtensionAPI,
  context: ExtensionContext,
  transcript: string,
  currentTitle: string | undefined,
  getPrefix: () => string,
  environment: Environment,
  titleTimeoutMs: number,
  controller: AbortController,
): Promise<string | undefined> {
  // Pi exposes ExtensionContext.model as Model<any>; the registry expects Model<Api>.
  const model = context.model as Model<Api> | undefined;
  if (model === undefined || !context.modelRegistry.hasConfiguredAuth(model)) {
    return undefined;
  }

  const prompt = buildTitlePrompt(transcript, currentTitle);
  const timeout = setTimeout(() => {
    controller.abort();
  }, titleTimeoutMs);
  try {
    const stream = context.modelRegistry.streamSimple(
      model,
      {
        systemPrompt: SYSTEM_PROMPT,
        messages: [
          {
            role: "user" as const,
            content: [{ type: "text" as const, text: prompt }],
            timestamp: Date.now(),
          },
        ],
      },
      {
        cacheRetention: "none",
        disableContinuation: true,
        sessionId: randomUUID(),
        signal: controller.signal,
      },
    );
    const response = await stream.result();
    if (
      controller.signal.aborted ||
      response.stopReason === "aborted" ||
      response.stopReason === "error"
    ) {
      return undefined;
    }

    const title = normalizeTitle(extractAssistantText(response.content));
    if (title === undefined || hasSessionName(pi)) {
      return undefined;
    }

    await applyTitle(
      pi,
      context,
      formatTitle(title, getPrefix()),
      environment,
      controller.signal,
    );
    return title;
  } finally {
    clearTimeout(timeout);
  }
}

export function registerTaskLabel(
  pi: ExtensionAPI,
  options: TaskLabelOptions = {},
): void {
  const environment = options.env ?? process.env;
  const configPath =
    options.persistSettings === false
      ? undefined
      : (options.configPath ?? defaultTaskLabelConfigPath());
  const loadedConfig = loadTaskLabelConfig(configPath);
  let fileConfig = normalizeTaskLabelConfig(loadedConfig);
  let settings = resolveTaskLabelSettings({
    config: loadedConfig,
    environment,
    ...(options.interval !== undefined && { interval: options.interval }),
    ...(options.prefix !== undefined && { prefix: options.prefix }),
  });
  const environmentOverrides: TaskLabelSettingKey[] = [];
  if (
    options.prefix === undefined &&
    environment["PI_TASK_LABEL_PREFIX"] !== undefined
  ) {
    environmentOverrides.push("prefix");
  }
  const environmentInterval = environment["PI_TASK_LABEL_INTERVAL"];
  if (
    environmentInterval !== undefined &&
    options.interval === undefined &&
    parseTitleInterval(environmentInterval) !== undefined
  ) {
    environmentOverrides.push("interval");
  }
  const titleTimeoutMs = options.titleTimeoutMs ?? TITLE_TIMEOUT_MS;

  const saveSettings = (
    next: TaskLabelSettings,
    setting: TaskLabelSettingKey,
  ): void => {
    const nextFileConfig =
      setting === "prefix"
        ? { ...fileConfig, prefix: next.prefix }
        : { ...fileConfig, interval: next.interval };
    const normalized = normalizeTaskLabelConfig(nextFileConfig);
    if (configPath !== undefined) {
      saveTaskLabelConfig(configPath, normalized);
    }
    fileConfig = normalized;
    settings =
      setting === "prefix"
        ? { ...settings, prefix: next.prefix }
        : { ...settings, interval: next.interval };
  };

  registerTaskLabelCommand(pi, {
    configPath,
    environmentOverrides,
    getSettings: () => settings,
    saveSettings,
  });

  let lastTitle: string | undefined;
  let activeRequest: AbortController | undefined;
  let completedTurns = 0;

  const resetSession = (): void => {
    activeRequest?.abort();
    activeRequest = undefined;
    lastTitle = undefined;
    completedTurns = 0;
  };

  pi.on("session_start", resetSession);
  pi.on("session_shutdown", resetSession);

  // agent_settled fires once per finished prompt run, after retries,
  // compaction, and queued work. turn_end fires for every model request
  // inside that run, so it cannot count user-facing turns.
  pi.on("agent_settled", (event, context) => {
    if (event.aborted) {
      return;
    }
    const turnIndex = completedTurns;
    completedTurns += 1;

    // pi-subagents names child sessions before binding extensions, so a named
    // session is a subagent or a user-named main session: skip its tab.
    if (
      activeRequest ||
      !isDueTurn(turnIndex, settings.interval) ||
      !canUpdateTitle(context, environment) ||
      hasSessionName(pi)
    ) {
      return;
    }
    const commandError = getTitleCommandError(environment);
    if (commandError !== undefined) {
      console.error("[task-label] title generation failed:", commandError);
      return;
    }

    let transcript: string;
    try {
      transcript = buildTranscript(context);
    } catch (error) {
      console.error("[task-label] transcript build failed:", error);
      return;
    }
    if (transcript.length === 0) {
      return;
    }

    const controller = new AbortController();
    activeRequest = controller;
    void generateTitle(
      pi,
      context,
      transcript,
      lastTitle,
      () => settings.prefix,
      environment,
      titleTimeoutMs,
      controller,
    )
      .then((title) => {
        if (title !== undefined && activeRequest === controller) {
          lastTitle = title;
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          console.error("[task-label] title generation failed:", error);
        }
      })
      .finally(() => {
        if (activeRequest === controller) {
          activeRequest = undefined;
        }
      });
  });
}

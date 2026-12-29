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
  normalizeTitle,
} from "./label";
import { isDueTurn, readTitleInterval, type Environment } from "./options";
import { applyTitle, canUpdateTitle } from "./rename";

export const TITLE_TIMEOUT_MS = 45_000;

export interface TaskLabelOptions {
  env?: Environment;
  interval?: number;
  titleTimeoutMs?: number;
}

async function generateTitle(
  pi: ExtensionAPI,
  context: ExtensionContext,
  transcript: string,
  currentTitle: string | undefined,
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
    if (title === undefined) {
      return undefined;
    }

    await applyTitle(pi, context, title, environment, controller.signal);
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
  const interval = options.interval ?? readTitleInterval(environment);
  const titleTimeoutMs = options.titleTimeoutMs ?? TITLE_TIMEOUT_MS;

  let lastTitle: string | undefined;
  let activeRequest: AbortController | undefined;

  pi.on("session_start", () => {
    activeRequest?.abort();
    activeRequest = undefined;
    lastTitle = undefined;
  });

  pi.on("session_shutdown", () => {
    activeRequest?.abort();
    activeRequest = undefined;
    lastTitle = undefined;
  });

  pi.on("turn_end", (event, context) => {
    // pi-subagents names child sessions before binding extensions, so a named
    // session is a subagent or a user-named main session: leave its tab alone.
    if (
      activeRequest ||
      event.outcome !== "completed" ||
      !isDueTurn(event.turnIndex, interval) ||
      !canUpdateTitle(context, environment) ||
      pi.getSessionName()
    ) {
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

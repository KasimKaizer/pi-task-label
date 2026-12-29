import path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Environment } from "./options";

export const REX_TIMEOUT_MS = 10_000;
export const TITLE_COMMAND_TIMEOUT_MS = 10_000;
export const TITLE_PLACEHOLDER = "{title}";

export type TitleTarget =
  "command" | "rex" | "tmux" | "zellij" | "wezterm" | "screen" | "ui" | "none";

export interface TitleCommandInvocation {
  command: string;
  args: string[];
}

export function resolveRexCommand(environment: Environment): string {
  const binDirectory = environment["REX_BIN_DIR"]?.trim();
  return binDirectory !== undefined && binDirectory.length > 0
    ? path.join(binDirectory, "rex")
    : "rex";
}

const DOUBLE_QUOTE_ESCAPES = new Set(['"', "\\", "$", "`", "\n"]);

export function tokenizeTitleCommand(input: string): string[] | undefined {
  const tokens: string[] = [];
  let current = "";
  let hasTokenStarted = false;
  let quote: "'" | '"' | undefined;
  let index = 0;

  while (index < input.length) {
    const character = input.charAt(index);
    index += 1;

    if (quote === "'") {
      if (character === "'") {
        quote = undefined;
      } else {
        current += character;
      }
      hasTokenStarted = true;
      continue;
    }

    if (character === "\\") {
      const next = index < input.length ? input.charAt(index) : undefined;
      if (quote === '"') {
        if (next !== undefined && DOUBLE_QUOTE_ESCAPES.has(next)) {
          index += 1;
          if (next !== "\n") {
            current += next;
          }
        } else {
          current += "\\";
        }
      } else {
        if (next === undefined) {
          return undefined;
        }
        index += 1;
        current += next;
      }
      hasTokenStarted = true;
      continue;
    }

    if (character === "'" || character === '"') {
      if (quote === '"' && character === '"') {
        quote = undefined;
      } else if (quote === undefined) {
        quote = character;
      } else {
        current += character;
      }
      hasTokenStarted = true;
      continue;
    }

    if (quote === '"') {
      current += character;
      hasTokenStarted = true;
      continue;
    }

    if (/\s/u.test(character)) {
      if (hasTokenStarted) {
        tokens.push(current);
        current = "";
        hasTokenStarted = false;
      }
      continue;
    }
    current += character;
    hasTokenStarted = true;
  }

  if (quote !== undefined) {
    return undefined;
  }
  if (hasTokenStarted) {
    tokens.push(current);
  }
  return tokens;
}

export function getTitleCommandError(
  environment: Environment,
): Error | undefined {
  const template = environment["PI_TASK_LABEL_COMMAND"];
  if (template === undefined || template.trim().length === 0) {
    return undefined;
  }
  const tokens = tokenizeTitleCommand(template);
  return tokens === undefined ||
    tokens.length === 0 ||
    tokens[0] === undefined ||
    tokens[0].length === 0
    ? new Error("invalid PI_TASK_LABEL_COMMAND")
    : undefined;
}

export function buildTitleCommand(
  template: string,
  title: string,
): TitleCommandInvocation {
  const tokens = tokenizeTitleCommand(template);
  if (tokens === undefined || tokens.length === 0) {
    throw new Error("invalid PI_TASK_LABEL_COMMAND");
  }
  const [command, ...templateArguments] = tokens;
  if (command === undefined || command.length === 0) {
    throw new Error("invalid PI_TASK_LABEL_COMMAND");
  }

  const hasPlaceholder = templateArguments.some((argument) =>
    argument.includes(TITLE_PLACEHOLDER),
  );
  const commandArguments = templateArguments.map((argument) =>
    argument.includes(TITLE_PLACEHOLDER)
      ? argument.replaceAll(TITLE_PLACEHOLDER, () => title)
      : argument,
  );
  if (!hasPlaceholder) {
    commandArguments.push(title);
  }
  return { command, args: commandArguments };
}

function hasTitleCommand(environment: Environment): boolean {
  const template = environment["PI_TASK_LABEL_COMMAND"];
  return template !== undefined && template.trim().length > 0;
}

function hasEnvironmentValue(
  environment: Environment,
  key: keyof Environment,
): boolean {
  const value = environment[key];
  return value !== undefined && value.trim().length > 0;
}

export function selectTitleTarget(
  context: Pick<ExtensionContext, "hasUI">,
  environment: Environment,
): TitleTarget {
  if (hasTitleCommand(environment)) {
    return "command";
  }
  if (hasEnvironmentValue(environment, "TMUX")) {
    return "tmux";
  }
  if (
    hasEnvironmentValue(environment, "ZELLIJ") ||
    hasEnvironmentValue(environment, "ZELLIJ_SESSION_NAME")
  ) {
    return "zellij";
  }
  if (hasEnvironmentValue(environment, "STY")) {
    return "screen";
  }
  if (hasEnvironmentValue(environment, "REX_BLOCK")) {
    return "rex";
  }
  if (hasEnvironmentValue(environment, "WEZTERM_PANE")) {
    return "wezterm";
  }
  return context.hasUI ? "ui" : "none";
}

export function canUpdateTitle(
  context: Pick<ExtensionContext, "hasUI">,
  environment: Environment,
): boolean {
  return selectTitleTarget(context, environment) !== "none";
}

function failureDetail(
  result: {
    code: number;
    killed: boolean;
    stderr: string;
    truncated?: boolean;
  },
  signal: AbortSignal,
): string {
  if (result.truncated === true) {
    return "output truncated";
  }
  const stderr = result.stderr.trim();
  if (stderr.length > 0) {
    return stderr;
  }
  if (result.killed && signal.aborted) {
    return "aborted";
  }
  return result.killed ? "timed out" : `exit code ${String(result.code)}`;
}

export async function applyTitle(
  pi: Pick<ExtensionAPI, "exec">,
  context: Pick<ExtensionContext, "hasUI" | "ui">,
  title: string,
  environment: Environment,
  signal: AbortSignal,
): Promise<void> {
  const target = selectTitleTarget(context, environment);
  if (target === "command") {
    const template = environment["PI_TASK_LABEL_COMMAND"];
    if (template === undefined) {
      throw new Error("invalid PI_TASK_LABEL_COMMAND");
    }
    const invocation = buildTitleCommand(template, title);
    const result = await pi.exec(invocation.command, invocation.args, {
      signal,
      timeout: TITLE_COMMAND_TIMEOUT_MS,
    });
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error("title command failed: " + failureDetail(result, signal));
    }
    return;
  }
  if (target === "rex") {
    const result = await pi.exec(
      resolveRexCommand(environment),
      ["window", "rename", "--", title],
      {
        signal,
        timeout: REX_TIMEOUT_MS,
      },
    );
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error("rex rename failed: " + failureDetail(result, signal));
    }
    return;
  }
  if (target === "tmux") {
    const pane = environment["TMUX_PANE"]?.trim();
    const commandArguments =
      pane !== undefined && pane.length > 0
        ? ["rename-window", "-t", pane, "--", title]
        : ["rename-window", "--", title];
    const result = await pi.exec("tmux", commandArguments, {
      signal,
      timeout: TITLE_COMMAND_TIMEOUT_MS,
    });
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error("tmux rename failed: " + failureDetail(result, signal));
    }
    return;
  }
  if (target === "zellij") {
    const result = await pi.exec(
      "zellij",
      ["action", "rename-tab", "--", title],
      {
        signal,
        timeout: TITLE_COMMAND_TIMEOUT_MS,
      },
    );
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error("zellij rename failed: " + failureDetail(result, signal));
    }
    return;
  }
  if (target === "wezterm") {
    const pane = environment["WEZTERM_PANE"]?.trim() ?? "";
    const result = await pi.exec(
      "wezterm",
      ["cli", "set-tab-title", "--pane-id", pane, "--", title],
      {
        signal,
        timeout: TITLE_COMMAND_TIMEOUT_MS,
      },
    );
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error(
        "wezterm rename failed: " + failureDetail(result, signal),
      );
    }
    return;
  }
  if (target === "screen") {
    const window = environment["WINDOW"]?.trim();
    const commandArguments =
      window !== undefined && window.length > 0
        ? ["-p", window, "-X", "title", title]
        : ["-X", "title", title];
    const result = await pi.exec("screen", commandArguments, {
      signal,
      timeout: TITLE_COMMAND_TIMEOUT_MS,
    });
    if (result.code !== 0 || result.killed || result.truncated) {
      throw new Error("screen rename failed: " + failureDetail(result, signal));
    }
    return;
  }
  if (target === "ui") {
    context.ui.setTitle(title);
  }
}

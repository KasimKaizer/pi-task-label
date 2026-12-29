import type {
  ExtensionAPI,
  ExtensionContext,
  Theme,
} from "@earendil-works/pi-coding-agent";
import type { Component } from "@earendil-works/pi-tui";
import { registerTaskLabel, type TaskLabelOptions } from "../src/extension";
import type { Environment } from "../src/options";

export interface ExecCall {
  command: string;
  args: string[];
  options: unknown;
}

export interface StreamOptionsRecord {
  cacheRetention?: unknown;
  disableContinuation?: unknown;
  sessionId?: unknown;
  signal?: unknown;
  [key: string]: unknown;
}

export interface StreamCall {
  model: unknown;
  context: unknown;
  options: StreamOptionsRecord;
}

export interface StreamResponse {
  stopReason: string;
  content: unknown[];
}

export interface ExecResultInput {
  code: number;
  stderr?: string;
  killed?: boolean;
  truncated?: boolean;
}

export type CustomFactory = (
  tui: { requestRender(): void },
  theme: Theme,
  keybindings: unknown,
  done: (result: unknown) => void,
) => Component;

export interface HarnessCommand {
  description?: string;
  handler: (arguments_: string, context: unknown) => unknown;
}

export interface HarnessConfig {
  configPath?: string | undefined;
  persistSettings?: boolean | undefined;
  environment?: Environment | undefined;
  interval?: number | undefined;
  prefix?: string | undefined;
  titleTimeoutMs?: number | undefined;
  mode?: "tui" | "rpc" | "json" | "print" | undefined;
  customUI?: ((factory: CustomFactory) => unknown) | undefined;
  hasUI?: boolean | undefined;
  hasModel?: boolean | undefined;
  hasAuth?: boolean | undefined;
  sessionName?: string | undefined;
  messages?: readonly unknown[] | undefined;
  projectionError?: Error | undefined;
  reply?: string | undefined;
  responseContent?: unknown[] | undefined;
  stopReason?: string | undefined;
  streamError?: Error | undefined;
  streamSimpleError?: Error | undefined;
  deferStream?: boolean | undefined;
  execResult?: ExecResultInput | undefined;
  execError?: Error | undefined;
  setTitleError?: Error | undefined;
}

export interface Notification {
  message: string;
  type: string | undefined;
}

export interface Harness {
  readonly execCalls: ExecCall[];
  readonly streamCalls: StreamCall[];
  readonly titles: string[];
  readonly authChecks: unknown[];
  readonly signals: AbortSignal[];
  readonly handlers: Map<string, (event: unknown, context: unknown) => unknown>;
  readonly commands: Map<string, HarnessCommand>;
  readonly notifications: Notification[];
  emitAgentSettled(event?: { aborted?: boolean }): Promise<void>;
  completeTurns(count: number): Promise<void>;
  emit(eventName: string, event?: unknown): Promise<void>;
  invokeCommand(name: string, arguments_?: string): Promise<unknown>;
  resolveStream(response?: StreamResponse): void;
  rejectStream(error: Error): void;
  flush(): Promise<void>;
}

const DEFAULT_REPLY = "fix-login-redirect";
const DEFAULT_MESSAGES: readonly unknown[] = [
  { role: "user", content: "Fix the login redirect bug" },
];

export async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function defaultResponse(config: HarnessConfig): StreamResponse {
  return {
    stopReason: config.stopReason ?? "stop",
    content: config.responseContent ?? [
      { type: "text", text: config.reply ?? DEFAULT_REPLY },
    ],
  };
}

export function createHarness(config: HarnessConfig = {}): Harness {
  const execCalls: ExecCall[] = [];
  const streamCalls: StreamCall[] = [];
  const titles: string[] = [];
  const authChecks: unknown[] = [];
  const signals: AbortSignal[] = [];
  const handlers = new Map<
    string,
    (event: unknown, context: unknown) => unknown
  >();
  const commands = new Map<string, HarnessCommand>();
  const notifications: Notification[] = [];

  let pending: PromiseWithResolvers<StreamResponse> | undefined;

  const pi = {
    on: (
      event: string,
      handler: (event: unknown, context: unknown) => unknown,
    ): (() => void) => {
      handlers.set(event, handler);
      return () => {
        handlers.delete(event);
      };
    },
    getSessionName: (): string | undefined => config.sessionName,
    registerCommand: (name: string, command: HarnessCommand): void => {
      commands.set(name, command);
    },
    exec: (
      command: string,
      commandArguments: string[],
      options?: unknown,
    ): Promise<unknown> => {
      execCalls.push({ command, args: commandArguments, options });
      if (config.execError) {
        return Promise.reject(config.execError);
      }
      const result = config.execResult ?? { code: 0 };
      return Promise.resolve({
        stdout: "",
        stderr: result.stderr ?? "",
        code: result.code,
        killed: result.killed ?? false,
        truncated: result.truncated ?? false,
      });
    },
  };

  const context = {
    mode: config.mode ?? "tui",
    hasUI: config.hasUI ?? true,
    model:
      config.hasModel === false
        ? undefined
        : {
            id: "mock-model",
            name: "Mock Model",
            provider: "mock",
            api: "mock",
          },
    modelRegistry: {
      hasConfiguredAuth: (model: unknown): boolean => {
        authChecks.push(model);
        return config.hasAuth ?? true;
      },
      streamSimple: (
        model: unknown,
        streamContext: unknown,
        options?: unknown,
      ): { result: () => Promise<StreamResponse> } => {
        if (config.streamSimpleError) {
          throw config.streamSimpleError;
        }
        const recordedOptions = (options ?? {}) as StreamOptionsRecord;
        streamCalls.push({
          model,
          context: streamContext,
          options: recordedOptions,
        });
        if (recordedOptions.signal instanceof AbortSignal) {
          signals.push(recordedOptions.signal);
        }
        if (config.deferStream) {
          pending = Promise.withResolvers<StreamResponse>();
          return {
            result: () =>
              pending?.promise ??
              Promise.reject(new Error("missing deferred stream")),
          };
        }
        return {
          result: () =>
            config.streamError
              ? Promise.reject(config.streamError)
              : Promise.resolve(defaultResponse(config)),
        };
      },
    },
    sessionManager: {
      buildSessionProjection: (): { messages: readonly unknown[] } => {
        if (config.projectionError) {
          throw config.projectionError;
        }
        return { messages: config.messages ?? DEFAULT_MESSAGES };
      },
    },
    ui: {
      setTitle: (title: string): void => {
        if (config.setTitleError) {
          throw config.setTitleError;
        }
        titles.push(title);
      },
      notify: (message: string, type?: string): void => {
        notifications.push({ message, type });
      },
      custom: (factory: unknown): Promise<unknown> =>
        Promise.resolve(
          config.customUI === undefined
            ? undefined
            : config.customUI(factory as CustomFactory),
        ),
    },
  } as unknown as ExtensionContext;

  const options: TaskLabelOptions = {
    env: config.environment ?? { REX_BLOCK: "block" },
    persistSettings: config.persistSettings ?? config.configPath !== undefined,
  };
  if (config.configPath !== undefined) {
    options.configPath = config.configPath;
  }
  if (config.interval !== undefined) {
    options.interval = config.interval;
  }
  if (config.prefix !== undefined) {
    options.prefix = config.prefix;
  }
  if (config.titleTimeoutMs !== undefined) {
    options.titleTimeoutMs = config.titleTimeoutMs;
  }
  registerTaskLabel(pi as unknown as ExtensionAPI, options);

  const emitAgentSettled = async (
    event: { aborted?: boolean } = {},
  ): Promise<void> => {
    const handler = handlers.get("agent_settled");
    handler?.(
      { type: "agent_settled", aborted: event.aborted ?? false },
      context,
    );
    await flushPromises();
  };

  return {
    execCalls,
    streamCalls,
    titles,
    authChecks,
    signals,
    handlers,
    commands,
    notifications,
    emitAgentSettled,
    async completeTurns(count: number): Promise<void> {
      for (let index = 0; index < count; index += 1) {
        await emitAgentSettled();
      }
    },
    async emit(eventName: string, event?: unknown): Promise<void> {
      const handler = handlers.get(eventName);
      handler?.(event, context);
      await flushPromises();
    },
    async invokeCommand(name: string, arguments_ = ""): Promise<unknown> {
      const command = commands.get(name);
      if (!command) {
        throw new Error(`missing command: ${name}`);
      }
      return await command.handler(arguments_, context);
    },
    resolveStream(response?: StreamResponse): void {
      pending?.resolve(response ?? defaultResponse(config));
      pending = undefined;
    },
    rejectStream(error: Error): void {
      pending?.reject(error);
      pending = undefined;
    },
    flush: flushPromises,
  };
}

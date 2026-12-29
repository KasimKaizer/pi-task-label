import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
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
}

export interface HarnessConfig {
  environment?: Environment | undefined;
  interval?: number | undefined;
  titleTimeoutMs?: number | undefined;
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

export interface Harness {
  readonly execCalls: ExecCall[];
  readonly streamCalls: StreamCall[];
  readonly titles: string[];
  readonly authChecks: unknown[];
  readonly signals: AbortSignal[];
  readonly handlers: Map<string, (event: unknown, context: unknown) => unknown>;
  emitTurnEnd(event: { outcome: string; turnIndex: number }): Promise<void>;
  emit(eventName: string): Promise<void>;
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
        killed: false,
        truncated: false,
      });
    },
  };

  const context = {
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
    },
  } as unknown as ExtensionContext;

  const options: TaskLabelOptions = {
    env: config.environment ?? { REX_BLOCK: "block" },
  };
  if (config.interval !== undefined) {
    options.interval = config.interval;
  }
  if (config.titleTimeoutMs !== undefined) {
    options.titleTimeoutMs = config.titleTimeoutMs;
  }
  registerTaskLabel(pi as unknown as ExtensionAPI, options);

  return {
    execCalls,
    streamCalls,
    titles,
    authChecks,
    signals,
    handlers,
    async emitTurnEnd(event: {
      outcome: string;
      turnIndex: number;
    }): Promise<void> {
      const handler = handlers.get("turn_end");
      handler?.(event, context);
      await flushPromises();
    },
    async emit(eventName: string): Promise<void> {
      const handler = handlers.get(eventName);
      handler?.(undefined, context);
      await flushPromises();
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

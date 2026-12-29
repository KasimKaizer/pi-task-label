import { setTimeout as delay } from "node:timers/promises";
import * as fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { SYSTEM_PROMPT, extractText, normalizeTitle } from "../src/label";
import {
  type HarnessConfig,
  type StreamCall,
  createHarness,
  flushPromises,
} from "./harness";

const TITLE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+){1,3}$/u;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

interface PromptContext {
  systemPrompt?: unknown;
  messages?: { role?: unknown; content?: unknown }[];
}

function promptText(call: StreamCall): string {
  const context = call.context as PromptContext;
  return extractText(context.messages?.[0]?.content);
}

function promptContext(call: StreamCall): PromptContext {
  return call.context as PromptContext;
}

function expectValidAppliedTitle(title: string): void {
  expect(title).toMatch(TITLE_PATTERN);
  expect(title.length).toBeLessThanOrEqual(48);
}

function expectValidStreamOptions(call: StreamCall): void {
  expect(call.options).toMatchObject({
    cacheRetention: "none",
    disableContinuation: true,
  });
  expect(call.options.sessionId).toMatch(UUID_PATTERN);
  expect(call.options.signal).toBeInstanceOf(AbortSignal);
  expect("maxTokens" in call.options).toBe(false);
}

async function renderTaskLabelPanel(
  environment: Record<string, string>,
  options: { interval?: number; prefix?: string } = {},
): Promise<string> {
  let output = "";
  const harness = createHarness({
    mode: "tui",
    hasUI: true,
    environment,
    ...options,
    customUI: (factory) => {
      const component = factory(
        { requestRender: vi.fn() },
        {
          fg: (_color: string, text: string): string => text,
          bold: (text: string): string => text,
        } as never,
        {},
        vi.fn(),
      );
      output = component.render(120).join("\n");
      return undefined;
    },
  });
  await harness.invokeCommand("task-label");
  return output;
}

describe("task-label extension", () => {
  it("generates a Rex window label after the first completed turn", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block" },
      reply: "Fix login redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });

    expect(harness.streamCalls).toHaveLength(1);
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.titles).toEqual([]);
    const call = harness.streamCalls[0];
    expect(call).toBeDefined();
    if (call === undefined) {
      return;
    }
    expectValidStreamOptions(call);
    const context = promptContext(call);
    expect(context.systemPrompt).toBe(SYSTEM_PROMPT);
    expect(context.messages).toHaveLength(1);
    expect(context.messages?.[0]?.role).toBe("user");
    expect(promptText(call)).toContain("Current tab label: (none)");
    expect(promptText(call)).toContain("<conversation>");
    expect(promptText(call)).toContain("Fix the login redirect bug");
    const execution = harness.execCalls[0];
    expect(execution).toBeDefined();
    if (execution === undefined) {
      return;
    }
    expect(execution.command).toBe("rex");
    expect(execution.args).toEqual([
      "window",
      "rename",
      "--",
      "fix-login-redirect",
    ]);
    expect(harness.signals[0]?.aborted).toBe(false);
  });

  it("uses the terminal title API outside Rex", async () => {
    const harness = createHarness({
      environment: {},
      hasUI: true,
      reply: "Rename the terminal tab",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });

    expect(harness.execCalls).toEqual([]);
    expect(harness.titles).toEqual(["rename-the-terminal-tab"]);
    expect(harness.streamCalls).toHaveLength(1);
  });

  it("does not generate titles without a title target", async () => {
    const harness = createHarness({
      environment: {},
      hasUI: false,
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });

    expect(harness.streamCalls).toHaveLength(0);
    expect(harness.execCalls).toEqual([]);
    expect(harness.titles).toEqual([]);
  });

  it("only runs on completed due turns for an active, unnamed target", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom("completed", "aborted", "error"),
        fc.integer({ min: -5, max: 100 }),
        fc.integer({ min: 1, max: 20 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (outcome, turnIndex, interval, useRex, hasUI, named) => {
          const environment = useRex ? { REX_BLOCK: "block" } : {};
          const harness = createHarness({
            environment,
            interval,
            hasUI,
            reply: "fix-login-redirect",
            ...(named && { sessionName: "subagent" }),
          });
          await harness.emitTurnEnd({ outcome, turnIndex });

          const isDue =
            turnIndex === 0 || (turnIndex > 0 && turnIndex % interval === 0);
          const shouldRun =
            outcome === "completed" && isDue && (useRex || hasUI) && !named;
          expect(harness.streamCalls).toHaveLength(shouldRun ? 1 : 0);
          expect(harness.execCalls).toHaveLength(shouldRun && useRex ? 1 : 0);
          expect(harness.titles).toHaveLength(shouldRun && !useRex ? 1 : 0);
        },
      ),
      { numRuns: 400 },
    );
  });

  it("applies arbitrary model text only after normalization", async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 1000 }),
        fc.boolean(),
        async (reply, useRex) => {
          const environment = useRex ? { REX_BLOCK: "block" } : {};
          const harness = createHarness({ environment, reply });
          await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });

          expect(harness.streamCalls).toHaveLength(1);
          const expected = normalizeTitle(reply);
          if (expected === undefined) {
            expect(harness.execCalls).toEqual([]);
            expect(harness.titles).toEqual([]);
            return;
          }
          expectValidAppliedTitle(expected);
          if (useRex) {
            expect(harness.execCalls).toHaveLength(1);
            expect(harness.execCalls[0]?.args).toEqual([
              "window",
              "rename",
              "--",
              expected,
            ]);
            expect(harness.titles).toEqual([]);
          } else {
            expect(harness.execCalls).toEqual([]);
            expect(harness.titles).toEqual([expected]);
          }
        },
      ),
      { numRuns: 500 },
    );
  });

  it("passes the previous applied title back to later prompts", async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 300 }),
        fc.string({ maxLength: 300 }),
        async (firstReply, secondReply) => {
          const config: HarnessConfig = {
            environment: { REX_BLOCK: "block" },
            interval: 10,
            reply: firstReply,
          };
          const harness = createHarness(config);
          await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
          const firstTitle = normalizeTitle(firstReply);

          config.reply = secondReply;
          await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
          expect(harness.streamCalls).toHaveLength(2);

          const firstCall = harness.streamCalls[0];
          const secondCall = harness.streamCalls[1];
          expect(firstCall).toBeDefined();
          expect(secondCall).toBeDefined();
          if (firstCall === undefined || secondCall === undefined) {
            return;
          }
          expectValidStreamOptions(firstCall);
          expectValidStreamOptions(secondCall);
          expect(firstCall.options.sessionId).not.toBe(
            secondCall.options.sessionId,
          );
          expect(promptText(firstCall)).toContain("Current tab label: (none)");
          expect(promptText(secondCall)).toContain(
            `Current tab label: ${firstTitle ?? "(none)"}`,
          );

          const expectedExecCount =
            (firstTitle === undefined ? 0 : 1) +
            (normalizeTitle(secondReply) === undefined ? 0 : 1);
          expect(harness.execCalls).toHaveLength(expectedExecCount);
        },
      ),
      { numRuns: 100 },
    );
  });

  it("renames every 10 turns and still updates duplicate titles", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block" },
      interval: 10,
      reply: "fix-login-redirect",
    });
    for (let turnIndex = 0; turnIndex <= 25; turnIndex += 1) {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex });
    }
    expect(harness.streamCalls).toHaveLength(3);
    expect(harness.execCalls).toHaveLength(3);
    expect(
      harness.execCalls.every(
        (call) =>
          call.args[0] === "window" &&
          call.args[1] === "rename" &&
          call.args[2] === "--" &&
          call.args[3] === "fix-login-redirect",
      ),
    ).toBe(true);
  });

  it("resolves REX_BIN_DIR to the rex executable", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block", REX_BIN_DIR: "/opt/rex/bin" },
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.command).toBe("/opt/rex/bin/rex");
  });

  it("prevents overlapping requests while allowing later updates", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      deferStream: true,
      reply: "first-label",
    };
    const harness = createHarness(config);
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.streamCalls).toHaveLength(1);
    const firstSignal = harness.signals[0];
    expect(firstSignal?.aborted).toBe(false);

    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
    expect(harness.streamCalls).toHaveLength(1);
    expect(harness.execCalls).toEqual([]);

    harness.resolveStream({
      stopReason: "stop",
      content: [{ type: "text", text: "first-label" }],
    });
    await flushPromises();
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "first-label",
    ]);

    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 20 });
    expect(harness.streamCalls).toHaveLength(2);
    harness.resolveStream({
      stopReason: "stop",
      content: [{ type: "text", text: "second-label" }],
    });
    await flushPromises();
    expect(harness.execCalls).toHaveLength(2);
    expect(harness.execCalls[1]?.args).toEqual([
      "window",
      "rename",
      "--",
      "second-label",
    ]);
  });

  it("aborts in-flight work on session shutdown and start", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      deferStream: true,
      reply: "old-label",
    };
    const harness = createHarness(config);
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    const oldSignal = harness.signals[0];
    expect(oldSignal?.aborted).toBe(false);

    await harness.emit("session_shutdown");
    expect(oldSignal?.aborted).toBe(true);
    await harness.emit("session_start");

    harness.resolveStream({
      stopReason: "stop",
      content: [{ type: "text", text: "old-label" }],
    });
    await flushPromises();
    expect(harness.execCalls).toEqual([]);
    expect(harness.titles).toEqual([]);

    config.reply = "new-label";
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.streamCalls).toHaveLength(2);
    const newCall = harness.streamCalls[1];
    expect(newCall).toBeDefined();
    if (newCall !== undefined) {
      expect(promptText(newCall)).toContain("Current tab label: (none)");
    }
    harness.resolveStream({
      stopReason: "stop",
      content: [{ type: "text", text: "new-label" }],
    });
    await flushPromises();
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "new-label",
    ]);
  });

  it("aborts timed-out requests without applying their late result", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      deferStream: true,
      reply: "late-label",
      titleTimeoutMs: 20,
    };
    const harness = createHarness(config);
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    const signal = harness.signals[0];
    expect(signal?.aborted).toBe(false);
    await delay(50);
    expect(signal?.aborted).toBe(true);

    harness.resolveStream({
      stopReason: "stop",
      content: [{ type: "text", text: "late-label" }],
    });
    await flushPromises();
    expect(harness.execCalls).toEqual([]);

    config.deferStream = false;
    config.reply = "fresh-label";
    config.titleTimeoutMs = 60_000;
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
    expect(harness.streamCalls).toHaveLength(2);
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "fresh-label",
    ]);
  });

  it("handles arbitrary stop reasons and response block shapes", async () => {
    const contentBlockArb = fc.oneof(
      fc.record({
        type: fc.constant("text"),
        text: fc.string({ maxLength: 200 }),
      }),
      fc.record({
        type: fc.constant("thinking"),
        thinking: fc.string({ maxLength: 100 }),
      }),
      fc.integer(),
      fc.constant(null),
    );
    await fc.assert(
      fc.property(
        fc.constantFrom(
          "stop",
          "length",
          "toolUse",
          "deferred",
          "error",
          "aborted",
        ),
        fc.array(contentBlockArb, { maxLength: 5 }),
        async (stopReason, content) => {
          const harness = createHarness({
            environment: { REX_BLOCK: "block" },
            stopReason,
            responseContent: content,
          });
          await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
          expect(harness.streamCalls).toHaveLength(1);
          const text = content
            .flatMap((block) =>
              block !== null &&
              typeof block === "object" &&
              (block as { type?: unknown }).type === "text" &&
              typeof (block as { text?: unknown }).text === "string"
                ? (block as { text: string }).text
                : [],
            )
            .join("\n");
          const expected =
            stopReason === "error" || stopReason === "aborted"
              ? undefined
              : normalizeTitle(text);
          if (expected === undefined) {
            expect(harness.execCalls).toEqual([]);
          } else {
            expect(harness.execCalls).toHaveLength(1);
            expect(harness.execCalls[0]?.args[3]).toBe(expected);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("skips requests for missing models, missing auth, and empty transcripts", async () => {
    const noModel = createHarness({
      environment: { REX_BLOCK: "block" },
      hasModel: false,
    });
    await noModel.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(noModel.authChecks).toEqual([]);
    expect(noModel.streamCalls).toEqual([]);

    const noAuth = createHarness({
      environment: { REX_BLOCK: "block" },
      hasAuth: false,
    });
    await noAuth.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(noAuth.authChecks).toHaveLength(1);
    expect(noAuth.streamCalls).toEqual([]);

    const emptyTranscript = createHarness({
      environment: { REX_BLOCK: "block" },
      messages: [
        { role: "system", content: "ignored" },
        { role: "user", content: " ".repeat(3) },
      ],
    });
    await emptyTranscript.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(emptyTranscript.authChecks).toEqual([]);
    expect(emptyTranscript.streamCalls).toEqual([]);
    expect(emptyTranscript.execCalls).toEqual([]);
  });

  it("includes only user and assistant transcript content in the prompt", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block" },
      reply: "fix-login-redirect",
      messages: [
        { role: "system", content: "top secret system prompt" },
        { role: "user", content: "Please fix the login bug" },
        { role: "toolResult", content: "secret tool output" },
        {
          role: "assistant",
          content: [
            { type: "text", text: "I will inspect the redirect handler" },
            { type: "toolCall", name: "read", arguments: { path: "login.ts" } },
          ],
        },
      ],
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    const call = harness.streamCalls[0];
    expect(call).toBeDefined();
    if (call === undefined) {
      return;
    }
    const prompt = promptText(call);
    expect(prompt).toContain("Please fix the login bug");
    expect(prompt).toContain("I will inspect the redirect handler");
    expect(prompt).toContain("read(");
    expect(prompt).not.toContain("top secret system prompt");
    expect(prompt).not.toContain("secret tool output");
  });

  it("logs and recovers when the model request rejects", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      streamError: new Error("provider down"),
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toEqual([]);
      expect(harness.streamCalls).toHaveLength(1);
      expect(consoleError).toHaveBeenCalled();

      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.streamCalls).toHaveLength(2);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("recovers when streamSimple throws synchronously", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block" },
      streamSimpleError: new Error("setup failed"),
    });
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.authChecks).toHaveLength(1);
      expect(harness.streamCalls).toEqual([]);
      expect(harness.execCalls).toEqual([]);
      expect(consoleError).toHaveBeenCalled();

      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.authChecks).toHaveLength(2);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("retries after rex failures and does not remember a failed title", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      execResult: { code: 1, stderr: "rex exploded" },
      interval: 10,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toHaveLength(1);
      expect(consoleError).toHaveBeenCalled();

      config.execResult = { code: 0 };
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.execCalls).toHaveLength(2);
      const secondCall = harness.streamCalls[1];
      expect(secondCall).toBeDefined();
      if (secondCall !== undefined) {
        expect(promptText(secondCall)).toContain("Current tab label: (none)");
      }
    } finally {
      consoleError.mockRestore();
    }
  });

  it("retries after pi.exec rejects", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      execError: new Error("spawn rex ENOENT"),
      interval: 10,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toHaveLength(1);
      expect(harness.execCalls[0]).toBeDefined();
      delete config.execError;
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.execCalls).toHaveLength(2);
      expect(harness.execCalls[1]?.args[3]).toBe("fix-login-redirect");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("recovers when the terminal title API throws", async () => {
    const config: HarnessConfig = {
      environment: {},
      hasUI: true,
      setTitleError: new Error("title failed"),
      interval: 10,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.titles).toEqual([]);
      expect(consoleError).toHaveBeenCalled();

      delete config.setTitleError;
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.titles).toEqual(["fix-login-redirect"]);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("handles transcript projection failures without starting a request", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block" },
      projectionError: new Error("corrupt session"),
      interval: 10,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.authChecks).toEqual([]);
      expect(harness.streamCalls).toEqual([]);
      expect(consoleError).toHaveBeenCalled();

      delete config.projectionError;
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.streamCalls).toHaveLength(1);
      expect(harness.execCalls).toHaveLength(1);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("does not call the model again for a named session", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block" },
      sessionName: "subagent",
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.streamCalls).toEqual([]);
    expect(harness.execCalls).toEqual([]);
  });

  it("uses the configured interval from the environment when options omit it", async () => {
    const harness = createHarness({
      environment: { REX_BLOCK: "block", PI_TASK_LABEL_INTERVAL: "2" },
      reply: "fix-login-redirect",
    });
    for (let turnIndex = 0; turnIndex <= 4; turnIndex += 1) {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex });
    }
    expect(harness.streamCalls).toHaveLength(3);
    expect(harness.execCalls).toHaveLength(3);
  });
  it("prepends the configured prefix and keeps prompts unprefixed", async () => {
    const config: HarnessConfig = {
      environment: { REX_BLOCK: "block", PI_TASK_LABEL_PREFIX: "pi: " },
      interval: 10,
      reply: "fix-login-redirect",
    };
    const harness = createHarness(config);
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "pi: fix-login-redirect",
    ]);

    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
    expect(harness.execCalls[1]?.args).toEqual([
      "window",
      "rename",
      "--",
      "pi: fix-login-redirect",
    ]);
    const secondCall = harness.streamCalls[1];
    expect(secondCall).toBeDefined();
    if (secondCall !== undefined) {
      expect(promptText(secondCall)).toContain(
        "Current tab label: fix-login-redirect",
      );
    }
  });

  it("places arbitrary prefixes literally before the label", async () => {
    await fc.assert(
      fc.property(
        fc.string({ maxLength: 50 }),
        fc.boolean(),
        async (prefix, useRex) => {
          const environment = useRex
            ? { REX_BLOCK: "block", PI_TASK_LABEL_PREFIX: prefix }
            : { PI_TASK_LABEL_PREFIX: prefix };
          const harness = createHarness({
            environment,
            hasUI: true,
            reply: "fix-login-redirect",
          });
          await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
          const expected = prefix + "fix-login-redirect";
          if (useRex) {
            expect(harness.execCalls[0]?.args[3]).toBe(expected);
            expect(harness.titles).toEqual([]);
          } else {
            expect(harness.titles).toEqual([expected]);
            expect(harness.execCalls).toEqual([]);
          }
        },
      ),
      { numRuns: 400 },
    );
  });

  it("allows the programmatic prefix option to override the environment", async () => {
    const harness = createHarness({
      environment: {
        REX_BLOCK: "block",
        PI_TASK_LABEL_PREFIX: "ignored:",
      },
      prefix: "cfg:",
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "cfg:fix-login-redirect",
    ]);
  });

  it.each([
    ["TMUX", "tmux", ["rename-window", "--", "fix-login-redirect"]],
    ["ZELLIJ", "zellij", ["action", "rename-tab", "--", "fix-login-redirect"]],
    [
      "ZELLIJ_SESSION_NAME",
      "zellij",
      ["action", "rename-tab", "--", "fix-login-redirect"],
    ],
    ["STY", "screen", ["-X", "title", "fix-login-redirect"]],
    [
      "WEZTERM_PANE",
      "wezterm",
      [
        "cli",
        "set-tab-title",
        "--pane-id",
        "present",
        "--",
        "fix-login-redirect",
      ],
    ],
  ])(
    "auto-detects %s through turn_end",
    async (marker, binary, expectedArguments) => {
      const harness = createHarness({
        environment: { [marker]: "present" },
        hasUI: false,
        reply: "fix-login-redirect",
      });
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toHaveLength(1);
      expect(harness.execCalls[0]?.command).toBe(binary);
      expect(harness.execCalls[0]?.args).toEqual(expectedArguments);
      expect(harness.titles).toEqual([]);
    },
  );

  it("treats killed title commands as failures", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      const harness = createHarness({
        environment: { REX_BLOCK: "block" },
        execResult: { code: 0, killed: true },
        reply: "fix-login-redirect",
      });
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toHaveLength(1);
      expect(consoleError).toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it("uses PI_TASK_LABEL_COMMAND without a Rex or UI title target", async () => {
    const harness = createHarness({
      environment: {
        PI_TASK_LABEL_COMMAND: "tmux rename-window -- {title}",
        PI_TASK_LABEL_PREFIX: "pi:",
      },
      hasUI: false,
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.titles).toEqual([]);
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.command).toBe("tmux");
    expect(harness.execCalls[0]?.args).toEqual([
      "rename-window",
      "--",
      "pi:fix-login-redirect",
    ]);
  });

  it("prefers a title command over Rex and appends the title without a placeholder", async () => {
    const harness = createHarness({
      environment: {
        PI_TASK_LABEL_COMMAND: "my-title-setter",
        REX_BLOCK: "block",
        REX_BIN_DIR: "/ignored",
      },
      reply: "fix-login-redirect",
    });
    await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(harness.execCalls).toHaveLength(1);
    expect(harness.execCalls[0]?.command).toBe("my-title-setter");
    expect(harness.execCalls[0]?.args).toEqual(["fix-login-redirect"]);
  });

  it("logs and retries title command failures", async () => {
    const config: HarnessConfig = {
      environment: { PI_TASK_LABEL_COMMAND: "setter {title}" },
      execResult: { code: 1, stderr: "command exploded" },
      interval: 10,
      hasUI: false,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toHaveLength(1);
      expect(consoleError).toHaveBeenCalled();

      config.execResult = { code: 0 };
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.execCalls).toHaveLength(2);
      expect(harness.execCalls[1]?.args).toEqual(["fix-login-redirect"]);
    } finally {
      consoleError.mockRestore();
    }
  });

  it("logs malformed title commands and recovers on the next due turn", async () => {
    const environment = { PI_TASK_LABEL_COMMAND: `setter "unterminated` };
    const config: HarnessConfig = {
      environment,
      interval: 10,
      hasUI: false,
    };
    const harness = createHarness(config);
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    try {
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
      expect(harness.execCalls).toEqual([]);
      expect(consoleError).toHaveBeenCalled();

      environment.PI_TASK_LABEL_COMMAND = "setter {title}";
      await harness.emitTurnEnd({ outcome: "completed", turnIndex: 10 });
      expect(harness.execCalls).toHaveLength(1);
      expect(harness.execCalls[0]?.command).toBe("setter");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("shows environment override warnings only when environment values apply", async () => {
    expect(
      await renderTaskLabelPanel({ PI_TASK_LABEL_INTERVAL: "2" }),
    ).toContain("Environment variables override interval");
    expect(
      await renderTaskLabelPanel({ PI_TASK_LABEL_INTERVAL: "not-a-number" }),
    ).not.toContain("Environment variables override");
    expect(
      await renderTaskLabelPanel(
        { PI_TASK_LABEL_INTERVAL: "2", PI_TASK_LABEL_PREFIX: "env:" },
        { interval: 5, prefix: "option:" },
      ),
    ).not.toContain("Environment variables override");
  });
});

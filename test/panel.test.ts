import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth, type Component } from "@earendil-works/pi-tui";
import * as fc from "fast-check";
import { afterEach, type Mock, describe, expect, it, vi } from "vitest";
import type { TaskLabelSettings } from "../src/config";
import {
  TASK_LABEL_COMMAND,
  type TaskLabelSettingKey,
  createTaskLabelPanel,
  formatIntervalDisplay,
  formatPrefixDisplay,
  registerTaskLabelCommand,
} from "../src/panel";
import {
  type Harness,
  type HarnessConfig,
  createHarness,
  flushPromises,
} from "./harness";

const ENTER = "\r";
const ESCAPE = "\u{1B}";
const DOWN = `${ESCAPE}[B`;
const CLEAR_LINE = "\u{15}";

function createFakeTheme(): Theme {
  return {
    fg: (_color: string, text: string): string => text,
    bold: (text: string): string => text,
  } as unknown as Theme;
}

function sendInput(component: Component, data: string): void {
  component.handleInput?.(data);
}

function typeText(component: Component, text: string): void {
  for (const character of text) {
    sendInput(component, character);
  }
}

function renderText(component: Component): string {
  return component.render(100).join("\n");
}

interface PanelFixture {
  component: Component;
  done: ReturnType<typeof vi.fn>;
  requestRender: ReturnType<typeof vi.fn>;
  saveSettings: Mock<(settings: TaskLabelSettings, setting: string) => void>;
}

interface CreateFixtureOptions {
  configPath?: string | undefined;
  environmentOverrides?: readonly string[];
  initial?: TaskLabelSettings;
  saveSettings?: (settings: TaskLabelSettings, setting: string) => void;
}

const NO_OPTIONS: CreateFixtureOptions = {};
const DEFAULT_SETTINGS: TaskLabelSettings = { interval: 10, prefix: "" };

function createFixture(
  options: CreateFixtureOptions = NO_OPTIONS,
): PanelFixture {
  const initial = options.initial ?? DEFAULT_SETTINGS;
  const done = vi.fn();
  const requestRender = vi.fn();
  const saveSettings = vi.fn(
    (settings: TaskLabelSettings, setting: string): void => {
      options.saveSettings?.(settings, setting);
    },
  );
  const component = createTaskLabelPanel({
    configPath:
      "configPath" in options ? options.configPath : "/tmp/pi-task-label.json",
    done,
    ...(options.environmentOverrides !== undefined && {
      environmentOverrides:
        options.environmentOverrides as readonly TaskLabelSettingKey[],
    }),
    requestRender,
    saveSettings,
    settings: initial,
    theme: createFakeTheme(),
  });
  return { component, done, requestRender, saveSettings };
}

function openPrefixSubmenu(component: Component): void {
  sendInput(component, ENTER);
}

function openIntervalSubmenu(component: Component): void {
  sendInput(component, DOWN);
  sendInput(component, ENTER);
}

describe("panel display formatting", () => {
  it("quotes non-empty prefixes and uses (none) for an empty prefix", async () => {
    expect(formatPrefixDisplay("")).toBe("(none)");
    await fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 100 }), (prefix) => {
        const display = formatPrefixDisplay(prefix);
        expect(JSON.parse(display)).toBe(prefix);
      }),
      { numRuns: 1000 },
    );
  });

  it("uses singular and plural interval labels", async () => {
    expect(formatIntervalDisplay(1)).toBe("1 turn");
    await fc.assert(
      fc.property(fc.integer({ min: 2, max: 10_000 }), (interval) => {
        expect(formatIntervalDisplay(interval)).toBe(
          `${String(interval)} turns`,
        );
      }),
      { numRuns: 1000 },
    );
  });
});

describe("task label settings panel", () => {
  it("renders the title, settings, and save destination text", () => {
    const { component } = createFixture();
    const text = renderText(component);
    expect(text).toContain("Task label settings");
    expect(text).toContain("Changes save to the Pi agent directory");
    expect(text).toContain("Prefix");
    expect(text).toContain("(none)");
    expect(text).toContain("Update every");
    expect(text).toContain("10 turns");
    expect(component.capturesViewportInput).toBe(true);
  });

  it("describes the in-memory destination when no config path exists", () => {
    const { component } = createFixture({ configPath: undefined });
    expect(renderText(component)).toContain(
      "Changes apply to this Pi session.",
    );
  });

  it("edits the prefix literally and updates the displayed value", () => {
    const { component, done, saveSettings } = createFixture();
    openPrefixSubmenu(component);
    expect(renderText(component)).toContain("Enter to save, Esc to cancel");
    typeText(component, "pi: ");
    sendInput(component, ENTER);

    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(saveSettings).toHaveBeenCalledWith(
      { interval: 10, prefix: "pi: " },
      "prefix",
    );
    expect(renderText(component)).toContain('"pi: "');
    expect(done).not.toHaveBeenCalled();
  });

  it("clears an existing prefix to (none)", () => {
    const { component, saveSettings } = createFixture({
      initial: { interval: 10, prefix: "pi: " },
    });
    openPrefixSubmenu(component);
    sendInput(component, CLEAR_LINE);
    sendInput(component, ENTER);
    expect(saveSettings).toHaveBeenCalledWith(
      { interval: 10, prefix: "" },
      "prefix",
    );
    expect(renderText(component)).toContain("(none)");
  });

  it("preserves arbitrary prefix text through the panel", async () => {
    const prefixArb = fc.stringMatching(/^[\w .,:;'"!?()[\]{}-]{0,30}$/u);
    await fc.assert(
      fc.property(prefixArb, (prefix) => {
        const { component, saveSettings } = createFixture();
        openPrefixSubmenu(component);
        typeText(component, prefix);
        sendInput(component, ENTER);
        expect(saveSettings).toHaveBeenCalledWith(
          { interval: 10, prefix },
          "prefix",
        );
        expect(renderText(component)).toContain(formatPrefixDisplay(prefix));
      }),
      { numRuns: 100 },
    );
  });

  it("cancels a prefix submenu with Escape without saving", () => {
    const { component, saveSettings } = createFixture();
    openPrefixSubmenu(component);
    typeText(component, "ignored");
    sendInput(component, ESCAPE);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(renderText(component)).not.toContain("Enter to save, Esc to cancel");
  });

  it("edits the interval and validates accepted values", () => {
    const { component, saveSettings } = createFixture();
    openIntervalSubmenu(component);
    expect(renderText(component)).toContain("Update every (turns)");
    sendInput(component, CLEAR_LINE);
    typeText(component, "0");
    sendInput(component, ENTER);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(renderText(component)).toContain(
      "Use a whole number from 1 to 10000.",
    );

    sendInput(component, CLEAR_LINE);
    typeText(component, " 5 ");
    sendInput(component, ENTER);
    expect(saveSettings).toHaveBeenCalledWith(
      { interval: 5, prefix: "" },
      "interval",
    );
    expect(renderText(component)).toContain("5 turns");
  });

  it("accepts only parseable interval input across arbitrary values", async () => {
    const rawArb = fc.stringMatching(/^[0-9 +\-a-z.]{0,10}$/u);
    await fc.assert(
      fc.property(rawArb, (raw) => {
        const { component, saveSettings } = createFixture();
        openIntervalSubmenu(component);
        sendInput(component, CLEAR_LINE);
        typeText(component, raw);
        sendInput(component, ENTER);
        const expected = parseIntervalForTest(raw);
        if (expected === undefined) {
          expect(saveSettings).not.toHaveBeenCalled();
        } else {
          expect(saveSettings).toHaveBeenCalledWith(
            { interval: expected, prefix: "" },
            "interval",
          );
        }
      }),
      { numRuns: 200 },
    );
  });

  it("keeps the previous values and shows an error when saving fails", () => {
    let shouldFail = true;
    const saveSettings = vi.fn((): void => {
      if (shouldFail) {
        throw new Error("disk full");
      }
    });
    const { component } = createFixture({ saveSettings });
    openPrefixSubmenu(component);
    typeText(component, "failed: ");
    sendInput(component, ENTER);
    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(renderText(component)).toContain(
      "Could not save settings: disk full",
    );
    expect(renderText(component)).toContain("(none)");

    shouldFail = false;
    openPrefixSubmenu(component);
    sendInput(component, CLEAR_LINE);
    typeText(component, "saved: ");
    sendInput(component, ENTER);
    expect(saveSettings).toHaveBeenCalledTimes(2);
    expect(renderText(component)).toContain('"saved: "');
    expect(renderText(component)).not.toContain("Could not save settings");
  });

  it("closes on Escape in the main list and requests renders", () => {
    const { component, done, requestRender } = createFixture();
    sendInput(component, DOWN);
    sendInput(component, ESCAPE);
    expect(done).toHaveBeenCalledTimes(1);
    expect(requestRender).toHaveBeenCalled();
  });

  it("renders safely at arbitrary widths", async () => {
    const { component } = createFixture({
      initial: {
        interval: 1000,
        prefix: "a very long prefix with spaces and punctuation: ",
      },
    });
    await fc.assert(
      fc.property(fc.integer({ min: 1, max: 120 }), (width) => {
        const lines = component.render(width);
        expect(lines.length).toBeGreaterThan(0);
        for (const line of lines) {
          expect(visibleWidth(line)).toBeLessThanOrEqual(width);
        }
      }),
      { numRuns: 200 },
    );
  });
});

describe("registerTaskLabelCommand", () => {
  it("registers the task-label command and rejects non-TUI mode", async () => {
    const commands: Record<string, { description?: string; handler: unknown }> =
      {};
    const notify = vi.fn();
    const custom = vi.fn();
    const pi = {
      registerCommand: (
        name: string,
        command: { description?: string; handler: unknown },
      ): void => {
        commands[name] = command;
      },
    };
    registerTaskLabelCommand(pi as never, {
      configPath: undefined,
      getSettings: () => ({ interval: 10, prefix: "" }),
      saveSettings: () => undefined,
    });
    const command = commands[TASK_LABEL_COMMAND];
    expect(TASK_LABEL_COMMAND).toBe("task-label");
    expect(command?.description).toBe(
      "Configure task label prefix and update interval",
    );
    expect(typeof command?.handler).toBe("function");
    const handler = command?.handler as (
      arguments_: string,
      context: {
        mode: string;
        ui: { custom: typeof custom; notify: typeof notify };
      },
    ) => Promise<void>;
    await handler("", { mode: "rpc", ui: { custom, notify } });
    expect(notify).toHaveBeenCalledWith(
      "/task-label requires TUI mode",
      "error",
    );
    expect(custom).not.toHaveBeenCalled();
  });
});

function parseIntervalForTest(raw: string): number | undefined {
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) {
    return undefined;
  }
  const value = Number(trimmed);
  return Number.isSafeInteger(value) && value <= 10_000 ? value : undefined;
}

const temporaryDirectories: string[] = [];

function createTemporaryDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "pi-task-label-panel-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
});

interface PanelSession {
  component(): Component;
  harness: Harness;
  pending: Promise<unknown>;
}

function startCommandPanel(config: HarnessConfig): PanelSession {
  let component: Component | undefined;
  const customUI: NonNullable<HarnessConfig["customUI"]> = (factory) =>
    new Promise<unknown>((resolve) => {
      component = factory(
        { requestRender: () => undefined },
        createFakeTheme(),
        undefined,
        (result) => {
          resolve(result);
        },
      );
    });
  const harness = createHarness({ ...config, customUI });
  const pending = harness.invokeCommand(TASK_LABEL_COMMAND);
  return {
    component() {
      if (component === undefined) {
        throw new Error("panel was not opened");
      }
      return component;
    },
    harness,
    pending,
  };
}

function editPrefix(component: Component, prefix: string): void {
  openPrefixSubmenu(component);
  sendInput(component, CLEAR_LINE);
  typeText(component, prefix);
  sendInput(component, ENTER);
}

function editInterval(component: Component, interval: string): void {
  openIntervalSubmenu(component);
  sendInput(component, CLEAR_LINE);
  typeText(component, interval);
  sendInput(component, ENTER);
}

describe("task-label command integration", () => {
  it("registers the command, saves panel changes, and applies them at runtime", async () => {
    const directory = createTemporaryDirectory();
    const configPath = path.join(directory, "agent", "pi-task-label.json");
    const session = startCommandPanel({
      configPath,
      environment: {},
      hasUI: true,
      reply: "fix-login-redirect",
    });
    await flushPromises();
    expect(session.harness.commands.get(TASK_LABEL_COMMAND)?.description).toBe(
      "Configure task label prefix and update interval",
    );
    const panel = session.component();
    expect(renderText(panel)).toContain("10 turns");

    editPrefix(panel, "pi: ");
    editInterval(panel, "2");
    sendInput(panel, ESCAPE);
    await session.pending;

    const stored: unknown = JSON.parse(readFileSync(configPath, "utf8"));
    expect(stored).toEqual({ prefix: "pi: ", interval: 2 });

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 1 });
    expect(session.harness.streamCalls).toHaveLength(0);

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 2 });
    expect(session.harness.streamCalls).toHaveLength(1);
    expect(session.harness.titles).toEqual(["pi: fix-login-redirect"]);

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 3 });
    expect(session.harness.streamCalls).toHaveLength(1);

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 4 });
    expect(session.harness.streamCalls).toHaveLength(2);
    expect(session.harness.streamCalls[1]).toBeDefined();
  });

  it("loads saved settings at startup and applies environment precedence", async () => {
    const directory = createTemporaryDirectory();
    const configPath = path.join(directory, "pi-task-label.json");
    writeFileSync(
      configPath,
      JSON.stringify({ prefix: "file: ", interval: 3 }),
      "utf8",
    );
    const session = startCommandPanel({
      configPath,
      environment: { PI_TASK_LABEL_INTERVAL: "2" },
      hasUI: true,
      reply: "fix-login-redirect",
    });
    await flushPromises();
    expect(renderText(session.component())).toContain('"file: "');
    expect(renderText(session.component())).toContain("2 turns");
    sendInput(session.component(), ESCAPE);
    await session.pending;

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 2 });
    expect(session.harness.titles).toEqual(["file: fix-login-redirect"]);
    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 3 });
    expect(session.harness.streamCalls).toHaveLength(1);
    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 4 });
    expect(session.harness.streamCalls).toHaveLength(2);
  });

  it("logs malformed config files, uses defaults, and lets the panel repair them", async () => {
    const directory = createTemporaryDirectory();
    const configPath = path.join(directory, "pi-task-label.json");
    writeFileSync(configPath, "{broken", "utf8");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const session = startCommandPanel({
      configPath,
      environment: {},
      hasUI: true,
      reply: "fix-login-redirect",
    });
    await flushPromises();
    expect(consoleError).toHaveBeenCalledWith(
      "[task-label] config parse failed:",
      expect.anything(),
    );
    consoleError.mockRestore();

    editPrefix(session.component(), "repaired: ");
    sendInput(session.component(), ESCAPE);
    await session.pending;
    const stored: unknown = JSON.parse(readFileSync(configPath, "utf8"));
    expect(stored).toEqual({ prefix: "repaired: " });

    await session.harness.emitTurnEnd({ outcome: "completed", turnIndex: 0 });
    expect(session.harness.titles).toEqual(["repaired: fix-login-redirect"]);
  });

  it("rejects non-TUI invocation through the extension command", async () => {
    const harness = createHarness({
      environment: {},
      mode: "rpc",
      hasUI: true,
    });
    await harness.invokeCommand(TASK_LABEL_COMMAND);
    expect(harness.notifications).toEqual([
      { message: "/task-label requires TUI mode", type: "error" },
    ]);
  });

  it("applies arbitrary panel edits across every later due turn", async () => {
    const prefixArb = fc.stringMatching(/^[\w :.-]{0,20}$/u);
    await fc.assert(
      fc.property(
        prefixArb,
        fc.integer({ min: 1, max: 5 }),
        async (prefix, interval) => {
          const session = startCommandPanel({
            environment: {},
            hasUI: true,
            reply: "fix-login-redirect",
          });
          await flushPromises();
          editPrefix(session.component(), prefix);
          editInterval(session.component(), String(interval));
          sendInput(session.component(), ESCAPE);
          await session.pending;

          let streamCount = 0;
          for (let turnIndex = 0; turnIndex <= 12; turnIndex += 1) {
            await session.harness.emitTurnEnd({
              outcome: "completed",
              turnIndex,
            });
            if (turnIndex === 0 || turnIndex % interval === 0) {
              streamCount += 1;
            }
            expect(session.harness.streamCalls).toHaveLength(streamCount);
          }
          expect(session.harness.titles.at(-1)).toBe(
            `${prefix}fix-login-redirect`,
          );
        },
      ),
      { numRuns: 40 },
    );
  });
});

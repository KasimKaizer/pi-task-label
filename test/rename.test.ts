import path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Environment } from "../src/options";
import {
  REX_TIMEOUT_MS,
  TITLE_COMMAND_TIMEOUT_MS,
  applyTitle,
  buildTitleCommand,
  canUpdateTitle,
  getTitleCommandError,
  resolveRexCommand,
  selectTitleTarget,
  tokenizeTitleCommand,
} from "../src/rename";

const NON_BREAKING_SPACE = String.fromCodePoint(160);

function expectedMultiplexerArguments(
  binary: string,
  title: string,
  environment: Environment,
): string[] {
  switch (binary) {
    case "tmux": {
      const pane = environment["TMUX_PANE"]?.trim() ?? "";
      return pane.length > 0
        ? ["rename-window", "-t", pane, "--", title]
        : ["rename-window", "--", title];
    }
    case "zellij": {
      return ["action", "rename-tab", "--", title];
    }
    case "wezterm": {
      const pane = environment["WEZTERM_PANE"]?.trim() ?? "";
      return ["cli", "set-tab-title", "--pane-id", pane, "--", title];
    }
    case "screen": {
      const window = environment["WINDOW"]?.trim() ?? "";
      return window.length > 0
        ? ["-p", window, "-X", "title", title]
        : ["-X", "title", title];
    }
    default: {
      throw new Error(`unexpected binary ${binary}`);
    }
  }
}

interface ExecInvocation {
  command: string;
  args: string[];
  options: { signal?: AbortSignal; timeout?: number } | undefined;
}

interface RenamerInput {
  code: number;
  stderr: string;
  killed?: boolean;
  truncated?: boolean;
  execError?: Error;
  hasUI?: boolean;
}

function createRenamers(input: RenamerInput): {
  execCalls: ExecInvocation[];
  titles: string[];
  pi: Pick<ExtensionAPI, "exec">;
  context: Pick<ExtensionContext, "hasUI" | "ui">;
} {
  const execCalls: ExecInvocation[] = [];
  const titles: string[] = [];
  const pi = {
    exec: (
      command: string,
      arguments_: string[],
      options?: { signal?: AbortSignal; timeout?: number },
    ): Promise<unknown> => {
      execCalls.push({ command, args: arguments_, options });
      if (input.execError) {
        return Promise.reject(input.execError);
      }
      return Promise.resolve({
        stdout: "",
        stderr: input.stderr,
        code: input.code,
        killed: input.killed ?? false,
        truncated: input.truncated ?? false,
      });
    },
  } as unknown as Pick<ExtensionAPI, "exec">;
  const context = {
    hasUI: input.hasUI ?? true,
    ui: {
      setTitle: (title: string): void => {
        titles.push(title);
      },
    },
  } as unknown as Pick<ExtensionContext, "hasUI" | "ui">;
  return { execCalls, titles, pi, context };
}

function environmentWith(values: Partial<Record<string, string>>): Environment {
  return values;
}

async function captureError(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

describe("title target selection", () => {
  it("prefers commands, then multiplexers, then Rex, then the terminal title API", async () => {
    const commandArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "\t\n", "true"),
      fc.string({ maxLength: 30 }),
    );
    const rexArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "\t\n", "block"),
      fc.string({ maxLength: 20 }),
    );
    const tmuxArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "/tmp/tmux-1000/default,1234,0"),
      fc.string({ maxLength: 20 }),
    );
    const zellijArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "zellij-session"),
      fc.string({ maxLength: 20 }),
    );
    const zellijSessionArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "session-name"),
      fc.string({ maxLength: 20 }),
    );
    const weztermArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "wezterm-pane-1"),
      fc.string({ maxLength: 20 }),
    );
    const screenArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "12345.tty"),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.property(
        commandArb,
        rexArb,
        tmuxArb,
        zellijArb,
        zellijSessionArb,
        weztermArb,
        screenArb,
        fc.boolean(),
        (
          command,
          rexBlock,
          tmux,
          zellij,
          zellijSession,
          wezterm,
          screen,
          hasUI,
        ) => {
          const environment: Environment = {
            ...(command !== undefined && { PI_TASK_LABEL_COMMAND: command }),
            ...(rexBlock !== undefined && { REX_BLOCK: rexBlock }),
            ...(tmux !== undefined && { TMUX: tmux }),
            ...(zellij !== undefined && { ZELLIJ: zellij }),
            ...(zellijSession !== undefined && {
              ZELLIJ_SESSION_NAME: zellijSession,
            }),
            ...(wezterm !== undefined && { WEZTERM_PANE: wezterm }),
            ...(screen !== undefined && { STY: screen }),
          };
          let expected = "none";
          if (command !== undefined && command.trim().length > 0) {
            expected = "command";
          } else if (tmux !== undefined && tmux.trim().length > 0) {
            expected = "tmux";
          } else if (
            (zellij !== undefined && zellij.trim().length > 0) ||
            (zellijSession !== undefined && zellijSession.trim().length > 0)
          ) {
            expected = "zellij";
          } else if (screen !== undefined && screen.trim().length > 0) {
            expected = "screen";
          } else if (rexBlock !== undefined && rexBlock.trim().length > 0) {
            expected = "rex";
          } else if (wezterm !== undefined && wezterm.trim().length > 0) {
            expected = "wezterm";
          } else if (hasUI) {
            expected = "ui";
          }
          expect(selectTitleTarget({ hasUI }, environment)).toBe(expected);
          expect(canUpdateTitle({ hasUI }, environment)).toBe(
            expected !== "none",
          );
        },
      ),
      { numRuns: 2000 },
    );
  });
});

describe("resolveRexCommand", () => {
  it("uses REX_BIN_DIR with rex and ignores blank values", () => {
    expect(resolveRexCommand({})).toBe("rex");
    expect(resolveRexCommand({ REX_BIN_DIR: "" })).toBe("rex");
    expect(resolveRexCommand({ REX_BIN_DIR: " \t\n" })).toBe("rex");
    expect(resolveRexCommand({ REX_BIN_DIR: "/usr/local/bin/" })).toBe(
      path.join("/usr/local/bin/", "rex"),
    );
    expect(resolveRexCommand({ REX_BIN_DIR: "/opt/rex" })).toBe("/opt/rex/rex");
  });
});

describe("tokenizeTitleCommand", () => {
  it("splits simple unquoted tokens across arbitrary whitespace", async () => {
    const tokenArb = fc.stringMatching(/^[a-z0-9_.:/-]{1,10}$/u);
    const tokensArb = fc.array(tokenArb, { maxLength: 10 });
    const separatorArb = fc.constantFrom(
      " ",
      "\t",
      "\n",
      "\r",
      "\v",
      "\f",
      "  ",
      NON_BREAKING_SPACE,
    );
    await fc.assert(
      fc.property(tokensArb, separatorArb, (tokens, separator) => {
        const input = tokens.join(separator);
        expect(tokenizeTitleCommand(input)).toEqual(tokens);
      }),
      { numRuns: 2000 },
    );
  });

  it("handles quotes, escapes, concatenation, and empty tokens", () => {
    expect(tokenizeTitleCommand("")).toEqual([]);
    expect(tokenizeTitleCommand(" \t\n\r\v\f ")).toEqual([]);
    expect(tokenizeTitleCommand("tmux rename-window {title}")).toEqual([
      "tmux",
      "rename-window",
      "{title}",
    ]);
    expect(tokenizeTitleCommand(`"my program" 'two words' plain`)).toEqual([
      "my program",
      "two words",
      "plain",
    ]);
    expect(tokenizeTitleCommand(`cmd "" ''`)).toEqual(["cmd", "", ""]);
    expect(tokenizeTitleCommand(`foo"bar"baz ""foo foo""`)).toEqual([
      "foobarbaz",
      "foo",
      "foo",
    ]);
    expect(tokenizeTitleCommand(`"it's" 'say "hi"'`)).toEqual([
      "it's",
      'say "hi"',
    ]);
    expect(tokenizeTitleCommand(String.raw`cmd "say \"hi\"" 'a\b'`)).toEqual([
      "cmd",
      'say "hi"',
      String.raw`a\b`,
    ]);
    expect(tokenizeTitleCommand(String.raw`cmd a\ b`)).toEqual(["cmd", "a b"]);
    expect(tokenizeTitleCommand(String.raw`cmd \\`)).toEqual(["cmd", "\\"]);
    expect(tokenizeTitleCommand(String.raw`cmd "foo\\"`)).toEqual([
      "cmd",
      "foo\\",
    ]);
    expect(tokenizeTitleCommand(String.raw`cmd "foo\\\"bar"`)).toEqual([
      "cmd",
      'foo\\"bar',
    ]);
    expect(tokenizeTitleCommand(String.raw`cmd "C:\new\path"`)).toEqual([
      "cmd",
      String.raw`C:\new\path`,
    ]);
    expect(tokenizeTitleCommand(String.raw`cmd "\a\$\\\`\""`)).toEqual([
      "cmd",
      '\\a$\\`"',
    ]);
    expect(tokenizeTitleCommand('cmd "line\\\ncontinued"')).toEqual([
      "cmd",
      "linecontinued",
    ]);
    expect(tokenizeTitleCommand("cmd ; | && $(echo x) `y`")).toEqual([
      "cmd",
      ";",
      "|",
      "&&",
      "$(echo",
      "x)",
      "`y`",
    ]);
    const parsedTokens = tokenizeTitleCommand("cmd a b");
    expect(parsedTokens).toEqual(["cmd", "a", "b"]);
    expect(tokenizeTitleCommand((parsedTokens ?? []).join(" "))).toEqual(
      parsedTokens,
    );
  });

  it("rejects unterminated quotes and dangling escapes", () => {
    expect(tokenizeTitleCommand(`cmd "unterminated`)).toBeUndefined();
    expect(tokenizeTitleCommand("cmd 'unterminated")).toBeUndefined();
    expect(tokenizeTitleCommand("cmd trailing\\")).toBeUndefined();
    expect(tokenizeTitleCommand(`cmd "abc\\`)).toBeUndefined();
  });
});

describe("getTitleCommandError", () => {
  it("returns undefined for blank or valid commands", () => {
    expect(getTitleCommandError({})).toBeUndefined();
    expect(getTitleCommandError({ PI_TASK_LABEL_COMMAND: "" })).toBeUndefined();
    expect(
      getTitleCommandError({ PI_TASK_LABEL_COMMAND: " \t\n" }),
    ).toBeUndefined();
    expect(
      getTitleCommandError({ PI_TASK_LABEL_COMMAND: "setter {title}" }),
    ).toBeUndefined();
  });

  it("reports invalid templates before any work runs", () => {
    for (const template of [
      `cmd "unterminated`,
      "cmd 'unterminated",
      "cmd \\",
      '"" {title}',
    ]) {
      const error = getTitleCommandError({ PI_TASK_LABEL_COMMAND: template });
      expect(error).toBeInstanceOf(Error);
      expect(error?.message).toBe("invalid PI_TASK_LABEL_COMMAND");
    }
  });
});

describe("buildTitleCommand", () => {
  it("replaces every placeholder literally without treating dollars specially", async () => {
    const titleArb = fc.oneof(
      fc.constantFrom("$&", "$$", "$1", "$`", "$'", "{title}", "a\\b", ""),
      fc.string({ maxLength: 100 }),
      fc.string({ maxLength: 100, unit: "grapheme" }),
    );
    await fc.assert(
      fc.property(titleArb, (title) => {
        expect(
          buildTitleCommand("setter --title {title} --again {title}", title),
        ).toEqual({
          command: "setter",
          args: ["--title", title, "--again", title],
        });
        expect(buildTitleCommand("setter --value={title}", title)).toEqual({
          command: "setter",
          args: ["--value=" + title],
        });
        expect(
          buildTitleCommand("setter --arg={title}:{title}", title),
        ).toEqual({
          command: "setter",
          args: ["--arg=" + title + ":" + title],
        });
      }),
      { numRuns: 1000 },
    );
  });

  it("appends the title when the template has no placeholder", async () => {
    const titleArb = fc.oneof(
      fc.constantFrom("$&", "$$", "$1", "{title}", ""),
      fc.string({ maxLength: 100 }),
    );
    await fc.assert(
      fc.property(titleArb, (title) => {
        expect(buildTitleCommand("tmux rename-window", title)).toEqual({
          command: "tmux",
          args: ["rename-window", title],
        });
        expect(buildTitleCommand("setter", title)).toEqual({
          command: "setter",
          args: [title],
        });
      }),
      { numRuns: 1000 },
    );
    expect(buildTitleCommand("setter --title {title}", "a{title}b")).toEqual({
      command: "setter",
      args: ["--title", "a{title}b"],
    });
  });

  it("rejects empty and malformed templates", () => {
    for (const template of ["", " ".repeat(3), `cmd "unterminated`, "cmd \\"]) {
      expect(() => buildTitleCommand(template, "fix-login")).toThrow(
        "invalid PI_TASK_LABEL_COMMAND",
      );
    }
    expect(() => buildTitleCommand('"" {title}', "fix-login")).toThrow(
      "invalid PI_TASK_LABEL_COMMAND",
    );
  });

  it("leaves a placeholder in the command token unreplaced and preserves other args", () => {
    expect(buildTitleCommand("{title} arg", "fix-login")).toEqual({
      command: "{title}",
      args: ["arg", "fix-login"],
    });
  });
});

describe("applyTitle", () => {
  it("uses Rex only for a non-blank REX_BLOCK without a command", async () => {
    const rexBlockArb = fc.oneof(
      fc.constant(undefined),
      fc.constantFrom("", " ", "\t"),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.property(
        rexBlockArb,
        fc.boolean(),
        fc.string({ maxLength: 100 }),
        fc.integer({ min: -5, max: 5 }),
        fc.string({ maxLength: 100 }),
        fc.boolean(),
        async (rexBlock, hasUI, title, code, stderr, killed) => {
          const environment: Environment =
            rexBlock === undefined ? {} : { REX_BLOCK: rexBlock };
          const renamers = createRenamers({ code, stderr, hasUI, killed });
          const signal = new AbortController().signal;
          const error = await captureError(
            applyTitle(
              renamers.pi,
              renamers.context,
              title,
              environment,
              signal,
            ),
          );
          const isRexTarget =
            rexBlock !== undefined && rexBlock.trim().length > 0;

          if (isRexTarget) {
            if (code === 0 && !killed) {
              expect(error).toBeUndefined();
            } else {
              expect(error).toBeInstanceOf(Error);
              const detail =
                stderr.trim() ||
                (killed ? "timed out" : `exit code ${String(code)}`);
              expect((error as Error).message).toBe(
                `rex rename failed: ${detail}`,
              );
            }
            expect(renamers.titles).toEqual([]);
            expect(renamers.execCalls).toHaveLength(1);
            const invocation = renamers.execCalls[0];
            expect(invocation?.command).toBe("rex");
            expect(invocation?.args).toEqual(["window", "rename", "--", title]);
            expect(invocation?.options?.timeout).toBe(REX_TIMEOUT_MS);
            expect(invocation?.options?.signal).toBe(signal);
            return;
          }
          if (hasUI) {
            expect(error).toBeUndefined();
            expect(renamers.execCalls).toEqual([]);
            expect(renamers.titles).toEqual([title]);
            return;
          }
          expect(error).toBeUndefined();
          expect(renamers.execCalls).toEqual([]);
          expect(renamers.titles).toEqual([]);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("runs an arbitrary title command with the expected argv", async () => {
    const cases = [
      {
        template: "tmux rename-window {title}",
        expected: (title: string) => ["rename-window", title],
      },
      {
        template: "wezterm cli set-tab-title --title {title}",
        expected: (title: string) => ["cli", "set-tab-title", "--title", title],
      },
      {
        template: "setter",
        expected: (title: string) => [title],
      },
      {
        template: "setter --value={title}",
        expected: (title: string) => ["--value=" + title],
      },
    ];
    for (const testCase of cases) {
      await fc.assert(
        fc.property(
          fc.string({ maxLength: 100 }),
          fc.integer({ min: -5, max: 5 }),
          fc.string({ maxLength: 100 }),
          fc.boolean(),
          async (title, code, stderr, killed) => {
            const environment = environmentWith({
              PI_TASK_LABEL_COMMAND: testCase.template,
              REX_BLOCK: "block",
            });
            const renamers = createRenamers({
              code,
              stderr,
              hasUI: false,
              killed,
            });
            const signal = new AbortController().signal;
            const error = await captureError(
              applyTitle(
                renamers.pi,
                renamers.context,
                title,
                environment,
                signal,
              ),
            );
            expect(renamers.titles).toEqual([]);
            expect(renamers.execCalls).toHaveLength(1);
            const invocation = renamers.execCalls[0];
            expect(invocation?.command).toBe(
              testCase.template.split(" ", 1)[0] ?? "",
            );
            expect(invocation?.args).toEqual(testCase.expected(title));
            expect(invocation?.options?.timeout).toBe(TITLE_COMMAND_TIMEOUT_MS);
            expect(invocation?.options?.signal).toBe(signal);
            if (code === 0 && !killed) {
              expect(error).toBeUndefined();
            } else {
              expect(error).toBeInstanceOf(Error);
              const detail =
                stderr.trim() ||
                (killed ? "timed out" : `exit code ${String(code)}`);
              expect((error as Error).message).toBe(
                `title command failed: ${detail}`,
              );
            }
          },
        ),
        { numRuns: 150 },
      );
    }
  });

  it("reports timeouts when the process is killed with empty stderr", async () => {
    const rex = createRenamers({ code: 137, stderr: "", killed: true });
    await expect(
      applyTitle(
        rex.pi,
        rex.context,
        "fix-login",
        { REX_BLOCK: "block" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("rex rename failed: timed out");

    const command = createRenamers({ code: 137, stderr: "", killed: true });
    await expect(
      applyTitle(
        command.pi,
        command.context,
        "fix-login",
        { PI_TASK_LABEL_COMMAND: "setter {title}" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("title command failed: timed out");
  });

  it("passes REX_BIN_DIR through to the Rex command", async () => {
    const rex = createRenamers({ code: 0, stderr: "" });
    await applyTitle(
      rex.pi,
      rex.context,
      "fix-login",
      { REX_BIN_DIR: "/opt/rex", REX_BLOCK: "block" },
      new AbortController().signal,
    );
    expect(rex.execCalls[0]?.command).toBe("/opt/rex/rex");
  });

  it("falls back to Rex or the title API for blank commands", async () => {
    const rex = createRenamers({ code: 0, stderr: "", hasUI: false });
    await applyTitle(
      rex.pi,
      rex.context,
      "fix-login-redirect",
      { PI_TASK_LABEL_COMMAND: " ".repeat(3), REX_BLOCK: "block" },
      new AbortController().signal,
    );
    expect(rex.execCalls[0]?.command).toBe("rex");
    expect(rex.execCalls[0]?.args).toEqual([
      "window",
      "rename",
      "--",
      "fix-login-redirect",
    ]);

    const ui = createRenamers({ code: 0, stderr: "", hasUI: true });
    await applyTitle(
      ui.pi,
      ui.context,
      "fix-login-redirect",
      { PI_TASK_LABEL_COMMAND: "", REX_BLOCK: "" },
      new AbortController().signal,
    );
    expect(ui.execCalls).toEqual([]);
    expect(ui.titles).toEqual(["fix-login-redirect"]);
  });

  it("throws on malformed commands and propagates execution failures", async () => {
    const malformed = createRenamers({ code: 0, stderr: "" });
    await expect(
      applyTitle(
        malformed.pi,
        malformed.context,
        "fix-login-redirect",
        { PI_TASK_LABEL_COMMAND: `cmd "unterminated` },
        new AbortController().signal,
      ),
    ).rejects.toThrow("invalid PI_TASK_LABEL_COMMAND");
    expect(malformed.execCalls).toEqual([]);

    const commandFailure = createRenamers({
      code: 0,
      stderr: "",
      execError: new Error("spawn title failed"),
    });
    await expect(
      applyTitle(
        commandFailure.pi,
        commandFailure.context,
        "fix-login-redirect",
        { PI_TASK_LABEL_COMMAND: "setter {title}" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("spawn title failed");

    const rexFailure = createRenamers({
      code: 0,
      stderr: "",
      execError: new Error("spawn rex failed"),
    });
    await expect(
      applyTitle(
        rexFailure.pi,
        rexFailure.context,
        "fix-login-redirect",
        { REX_BLOCK: "block" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("spawn rex failed");

    const context = {
      hasUI: true,
      ui: {
        setTitle: (): void => {
          throw new Error("setTitle failed");
        },
      },
    } as unknown as Pick<ExtensionContext, "hasUI" | "ui">;
    const renamers = createRenamers({ code: 0, stderr: "" });
    await expect(
      applyTitle(
        renamers.pi,
        context,
        "fix-login-redirect",
        {},
        new AbortController().signal,
      ),
    ).rejects.toThrow("setTitle failed");
  });
});

describe("applyTitle built-in multiplexers", () => {
  it.each([
    ["tmux", "TMUX", "tmux"],
    ["zellij", "ZELLIJ", "zellij"],
    ["zellij session", "ZELLIJ_SESSION_NAME", "zellij"],
    ["wezterm", "WEZTERM_PANE", "wezterm"],
    ["screen", "STY", "screen"],
  ])(
    "uses %s when its environment marker is set",
    async (_name, marker, binary) => {
      const environment: Environment = { [marker]: "present" };
      const renamers = createRenamers({ code: 0, stderr: "", hasUI: false });
      const signal = new AbortController().signal;

      await applyTitle(
        renamers.pi,
        renamers.context,
        "fix-login",
        environment,
        signal,
      );

      const expectedArguments = expectedMultiplexerArguments(
        binary,
        "fix-login",
        environment,
      );
      expect(renamers.execCalls).toHaveLength(1);
      expect(renamers.execCalls[0]).toEqual({
        command: binary,
        args: expectedArguments,
        options: { signal, timeout: TITLE_COMMAND_TIMEOUT_MS },
      });
      expect(renamers.titles).toEqual([]);
    },
  );

  it("targets the tmux pane, WezTerm pane, and screen window after trimming", async () => {
    for (const { environment, binary, expectedArguments } of [
      {
        environment: { TMUX: "tmux", TMUX_PANE: " %4 " },
        binary: "tmux",
        expectedArguments: ["rename-window", "-t", "%4", "--", "fix-login"],
      },
      {
        environment: { WEZTERM_PANE: " 7 " },
        binary: "wezterm",
        expectedArguments: [
          "cli",
          "set-tab-title",
          "--pane-id",
          "7",
          "--",
          "fix-login",
        ],
      },
      {
        environment: { STY: "123.pts-0", WINDOW: " 2 " },
        binary: "screen",
        expectedArguments: ["-p", "2", "-X", "title", "fix-login"],
      },
      {
        environment: { TMUX: "tmux", TMUX_PANE: " ".repeat(3) },
        binary: "tmux",
        expectedArguments: ["rename-window", "--", "fix-login"],
      },
      {
        environment: { STY: "123.pts-0", WINDOW: " ".repeat(2) },
        binary: "screen",
        expectedArguments: ["-X", "title", "fix-login"],
      },
    ]) {
      const renamers = createRenamers({ code: 0, stderr: "", hasUI: false });
      const signal = new AbortController().signal;
      await applyTitle(
        renamers.pi,
        renamers.context,
        "fix-login",
        environment,
        signal,
      );
      expect(renamers.execCalls).toEqual([
        {
          command: binary,
          args: expectedArguments,
          options: { signal, timeout: TITLE_COMMAND_TIMEOUT_MS },
        },
      ]);
    }
  });

  it("applies marker priority and command override", async () => {
    const cases: { environment: Environment; binary: string }[] = [
      {
        environment: {
          PI_TASK_LABEL_COMMAND: "setter {title}",
          TMUX: "tmux",
          REX_BLOCK: "block",
        },
        binary: "setter",
      },
      {
        environment: { TMUX: "tmux", ZELLIJ: "zellij", REX_BLOCK: "block" },
        binary: "tmux",
      },
      {
        environment: {
          ZELLIJ_SESSION_NAME: "zellij",
          STY: "screen",
          REX_BLOCK: "block",
        },
        binary: "zellij",
      },
      {
        environment: { STY: "screen", REX_BLOCK: "block", WEZTERM_PANE: "1" },
        binary: "screen",
      },
      {
        environment: { REX_BLOCK: "block", WEZTERM_PANE: "1" },
        binary: "rex",
      },
      {
        environment: { WEZTERM_PANE: "1", REX_BLOCK: " ".repeat(3) },
        binary: "wezterm",
      },
    ];
    for (const testCase of cases) {
      const renamers = createRenamers({ code: 0, stderr: "", hasUI: false });
      const signal = new AbortController().signal;
      await applyTitle(
        renamers.pi,
        renamers.context,
        "fix-login",
        testCase.environment,
        signal,
      );
      expect(renamers.execCalls[0]?.command).toBe(testCase.binary);
    }
  });

  it("propagates multiplexer execution rejections", async () => {
    for (const marker of [
      "TMUX",
      "ZELLIJ",
      "ZELLIJ_SESSION_NAME",
      "WEZTERM_PANE",
      "STY",
    ]) {
      const renamers = createRenamers({
        code: 0,
        stderr: "",
        execError: new Error("spawn failed"),
      });
      await expect(
        applyTitle(
          renamers.pi,
          renamers.context,
          "fix-login",
          { [marker]: "present" },
          new AbortController().signal,
        ),
      ).rejects.toThrow("spawn failed");
    }
  });

  it("reports truncation and aborts distinctly from timeouts", async () => {
    const timedOut = createRenamers({
      code: 1,
      stderr: "",
      killed: true,
    });
    await expect(
      applyTitle(
        timedOut.pi,
        timedOut.context,
        "fix-login",
        { TMUX: "tmux" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("tmux rename failed: timed out");

    const truncated = createRenamers({
      code: 1,
      stderr: "",
      killed: true,
      truncated: true,
    });
    await expect(
      applyTitle(
        truncated.pi,
        truncated.context,
        "fix-login",
        { TMUX: "tmux" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("tmux rename failed: output truncated");

    const truncatedWithStderr = createRenamers({
      code: 1,
      stderr: "partial error",
      killed: true,
      truncated: true,
    });
    await expect(
      applyTitle(
        truncatedWithStderr.pi,
        truncatedWithStderr.context,
        "fix-login",
        { TMUX: "tmux" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("tmux rename failed: output truncated");

    const controller = new AbortController();
    controller.abort();
    const aborted = createRenamers({
      code: 143,
      stderr: "",
      killed: true,
    });
    await expect(
      applyTitle(
        aborted.pi,
        aborted.context,
        "fix-login",
        { TMUX: "tmux" },
        controller.signal,
      ),
    ).rejects.toThrow("tmux rename failed: aborted");

    const exitedAfterAbort = createRenamers({
      code: 2,
      stderr: "",
      killed: false,
    });
    await expect(
      applyTitle(
        exitedAfterAbort.pi,
        exitedAfterAbort.context,
        "fix-login",
        { TMUX: "tmux" },
        controller.signal,
      ),
    ).rejects.toThrow("tmux rename failed: exit code 2");
  });

  it("applies multiplexer targets across arbitrary titles and failures", async () => {
    const targetArb = fc.constantFrom(
      { environment: { TMUX: "present" }, binary: "tmux" },
      {
        environment: { TMUX: "present", TMUX_PANE: " %7 " },
        binary: "tmux",
      },
      {
        environment: { TMUX: "present", TMUX_PANE: " ".repeat(3) },
        binary: "tmux",
      },
      { environment: { ZELLIJ: "present" }, binary: "zellij" },
      {
        environment: { ZELLIJ_SESSION_NAME: "present" },
        binary: "zellij",
      },
      {
        environment: { WEZTERM_PANE: "present" },
        binary: "wezterm",
      },
      { environment: { STY: "present" }, binary: "screen" },
      {
        environment: { STY: "present", WINDOW: " 4 " },
        binary: "screen",
      },
      {
        environment: { STY: "present", WINDOW: " " },
        binary: "screen",
      },
    );
    await fc.assert(
      fc.property(
        targetArb,
        fc.string({ maxLength: 40 }),
        fc.integer({ min: -3, max: 3 }),
        fc.string({ maxLength: 30 }),
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        async (target, title, code, stderr, killed, truncated, hasUI) => {
          const renamers = createRenamers({
            code,
            stderr,
            killed,
            truncated,
            hasUI,
          });
          const signal = new AbortController().signal;
          const error = await captureError(
            applyTitle(
              renamers.pi,
              renamers.context,
              title,
              target.environment,
              signal,
            ),
          );
          expect(renamers.execCalls).toHaveLength(1);
          const call = renamers.execCalls[0];
          expect(call?.command).toBe(target.binary);
          expect(call?.args).toEqual(
            expectedMultiplexerArguments(
              target.binary,
              title,
              target.environment,
            ),
          );
          expect(call?.options?.timeout).toBe(TITLE_COMMAND_TIMEOUT_MS);
          expect(call?.options?.signal).toBe(signal);
          expect(renamers.titles).toEqual([]);
          if (code === 0 && !killed && !truncated) {
            expect(error).toBeUndefined();
          } else {
            expect(error).toBeInstanceOf(Error);
            const detail = truncated
              ? "output truncated"
              : stderr.trim() ||
                (killed ? "timed out" : `exit code ${String(code)}`);
            expect((error as Error).message).toBe(
              `${target.binary} rename failed: ${detail}`,
            );
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});

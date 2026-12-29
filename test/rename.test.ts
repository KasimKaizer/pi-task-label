import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Environment } from "../src/options";
import { REX_TIMEOUT_MS, applyTitle, resolveRexCommand } from "../src/rename";

interface ExecInvocation {
  command: string;
  args: string[];
  options: { signal?: AbortSignal; timeout?: number } | undefined;
}

function createRenamers(input: {
  code: number;
  stderr: string;
  execError?: Error;
}): {
  execCalls: ExecInvocation[];
  titles: string[];
  pi: Pick<ExtensionAPI, "exec">;
  context: Pick<ExtensionContext, "ui">;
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
        killed: false,
        truncated: false,
      });
    },
  } as unknown as Pick<ExtensionAPI, "exec">;
  const context = {
    ui: {
      setTitle: (title: string): void => {
        titles.push(title);
      },
    },
  } as unknown as Pick<ExtensionContext, "ui">;
  return { execCalls, titles, pi, context };
}

describe("applyTitle", () => {
  it("uses rex exactly when REX_BLOCK is truthy and handles success or failure", async () => {
    const rexBlockArb = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.property(
        rexBlockArb,
        fc.string({ maxLength: 100 }),
        fc.integer({ min: -5, max: 5 }),
        fc.string({ maxLength: 100 }),
        async (rexBlock, title, code, stderr) => {
          const environment: Environment =
            rexBlock === undefined ? {} : { REX_BLOCK: rexBlock };
          const renamers = createRenamers({ code, stderr });
          const signal = new AbortController().signal;

          if (rexBlock) {
            let error: unknown;
            try {
              await applyTitle(
                renamers.pi,
                renamers.context,
                title,
                environment,
                signal,
              );
            } catch (error_: unknown) {
              error = error_;
            }
            if (code === 0) {
              expect(error).toBeUndefined();
            } else {
              expect(error).toBeInstanceOf(Error);
              expect((error as Error).message).toBe(
                `rex rename failed: ${stderr.trim()}`,
              );
            }
            expect(renamers.titles).toEqual([]);
            expect(renamers.execCalls).toHaveLength(1);
            const invocation = renamers.execCalls[0];
            expect(invocation?.command).toBe(resolveRexCommand(environment));
            expect(invocation?.args).toEqual(["window", "rename", title]);
            expect(invocation?.options?.timeout).toBe(REX_TIMEOUT_MS);
            expect(invocation?.options?.signal).toBe(signal);
          } else {
            await expect(
              applyTitle(
                renamers.pi,
                renamers.context,
                title,
                environment,
                signal,
              ),
            ).resolves.toBeUndefined();
            expect(renamers.execCalls).toEqual([]);
            expect(renamers.titles).toEqual([title]);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("falls back to the terminal title API for an empty REX_BLOCK", async () => {
    const renamers = createRenamers({ code: 1, stderr: "should not run" });
    await applyTitle(
      renamers.pi,
      renamers.context,
      "fix-login-redirect",
      { REX_BLOCK: "" },
      new AbortController().signal,
    );
    expect(renamers.execCalls).toEqual([]);
    expect(renamers.titles).toEqual(["fix-login-redirect"]);
  });

  it("propagates pi.exec rejections", async () => {
    const renamers = createRenamers({
      code: 0,
      stderr: "",
      execError: new Error("spawn failed"),
    });
    await expect(
      applyTitle(
        renamers.pi,
        renamers.context,
        "fix-login-redirect",
        { REX_BLOCK: "block" },
        new AbortController().signal,
      ),
    ).rejects.toThrow("spawn failed");
  });

  it("propagates setTitle failures", async () => {
    const context = {
      ui: {
        setTitle: (): void => {
          throw new Error("setTitle failed");
        },
      },
    } as unknown as Pick<ExtensionContext, "ui">;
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

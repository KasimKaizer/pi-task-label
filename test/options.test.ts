import path from "node:path";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TITLE_INTERVAL,
  MAX_TITLE_INTERVAL,
  isDueTurn,
  readTitleInterval,
  type Environment,
} from "../src/options";
import { canUpdateTitle, resolveRexCommand } from "../src/rename";

function expectedInterval(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_TITLE_INTERVAL;
  }
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) {
    return DEFAULT_TITLE_INTERVAL;
  }
  const value = Number(trimmed);
  return !Number.isSafeInteger(value) || value > MAX_TITLE_INTERVAL
    ? DEFAULT_TITLE_INTERVAL
    : value;
}

describe("readTitleInterval", () => {
  it("matches the documented parsing rules for arbitrary environment values", async () => {
    const rawArb = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 40 }),
    );
    await fc.assert(
      fc.property(rawArb, (raw) => {
        const environment: Environment =
          raw === undefined ? {} : { PI_TASK_LABEL_INTERVAL: raw };
        expect(readTitleInterval(environment)).toBe(expectedInterval(raw));
      }),
      { numRuns: 3000 },
    );
  });

  it("handles boundary and numeric edge cases", () => {
    const cases: [string | undefined, number][] = [
      [undefined, 10],
      ["", 10],
      [" ".repeat(3), 10],
      ["1", 1],
      [" 42 ", 42],
      ["010", 10],
      ["0", 10],
      ["-1", 10],
      ["+1", 10],
      ["1.5", 10],
      ["1e2", 10],
      ["0x10", 10],
      ["Infinity", 10],
      ["NaN", 10],
      [String(MAX_TITLE_INTERVAL), MAX_TITLE_INTERVAL],
      [String(MAX_TITLE_INTERVAL + 1), 10],
      ["9".repeat(10_000), 10],
    ];
    for (const [raw, expected] of cases) {
      const environment: Environment =
        raw === undefined ? {} : { PI_TASK_LABEL_INTERVAL: raw };
      expect(readTitleInterval(environment)).toBe(expected);
    }
  });

  it("uses the default when the environment variable is absent", () => {
    expect(readTitleInterval({})).toBe(DEFAULT_TITLE_INTERVAL);
  });
});

describe("isDueTurn", () => {
  it("matches the zero-and-multiples rule for safe turn indices", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: -1000, max: 1000 }),
        fc.integer({ min: -10, max: 1000 }),
        (turnIndex, interval) => {
          const isExpected =
            turnIndex >= 0 &&
            (turnIndex === 0 || (interval >= 1 && turnIndex % interval === 0));
          expect(isDueTurn(turnIndex, interval)).toBe(isExpected);
        },
      ),
      { numRuns: 3000 },
    );
  });

  it("rejects invalid turn indices and intervals", () => {
    expect(isDueTurn(0, 10)).toBe(true);
    expect(isDueTurn(10, 10)).toBe(true);
    expect(isDueTurn(9, 10)).toBe(false);
    expect(isDueTurn(-10, 10)).toBe(false);
    expect(isDueTurn(NaN, 10)).toBe(false);
    expect(isDueTurn(Infinity, 10)).toBe(false);
    expect(isDueTurn(1.5, 10)).toBe(false);
    expect(isDueTurn(0, 0)).toBe(true);
    expect(isDueTurn(10, 0)).toBe(false);
    expect(isDueTurn(10, -5)).toBe(false);
    expect(isDueTurn(10, NaN)).toBe(false);
    expect(isDueTurn(10, 2.5)).toBe(false);
  });
});

describe("resolveRexCommand", () => {
  it("joins REX_BIN_DIR with rex and falls back to rex", async () => {
    const binDirectoryArb = fc.oneof(
      fc.constant(undefined),
      fc.constant(""),
      fc.string({ maxLength: 100 }),
    );
    await fc.assert(
      fc.property(binDirectoryArb, (binDirectory) => {
        const environment: Environment =
          binDirectory === undefined ? {} : { REX_BIN_DIR: binDirectory };
        const expected = binDirectory ? path.join(binDirectory, "rex") : "rex";
        expect(resolveRexCommand(environment)).toBe(expected);
      }),
      { numRuns: 1000 },
    );
  });

  it("handles empty and trailing-slash directories", () => {
    expect(resolveRexCommand({})).toBe("rex");
    expect(resolveRexCommand({ REX_BIN_DIR: "" })).toBe("rex");
    expect(resolveRexCommand({ REX_BIN_DIR: "/usr/local/bin/" })).toBe(
      path.join("/usr/local/bin/", "rex"),
    );
  });
});

describe("canUpdateTitle", () => {
  it("uses the exact truthiness of REX_BLOCK or hasUI", async () => {
    const rexBlockArb = fc.oneof(
      fc.constant(undefined),
      fc.constant(""),
      fc.string({ maxLength: 20 }),
    );
    await fc.assert(
      fc.property(rexBlockArb, fc.boolean(), (rexBlock, hasUI) => {
        const environment: Environment =
          rexBlock === undefined ? {} : { REX_BLOCK: rexBlock };
        expect(canUpdateTitle({ hasUI }, environment)).toBe(
          Boolean(rexBlock) || hasUI,
        );
      }),
      { numRuns: 1000 },
    );
  });
});

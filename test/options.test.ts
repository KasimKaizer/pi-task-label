import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TITLE_INTERVAL,
  MAX_TITLE_INTERVAL,
  isDueTurn,
  isValidTitleInterval,
  parseTitleInterval,
  readTitleInterval,
  readTitlePrefix,
  type Environment,
} from "../src/options";

const NON_BREAKING_SPACE = String.fromCodePoint(160);
const ARABIC_INDIC_THREE = String.fromCodePoint(1635);
const invalidIntervalStrings = [
  "",
  " ",
  "\t\n",
  "0",
  "00",
  "010",
  "-1",
  "+1",
  "1.5",
  "1e2",
  "0x10",
  "1_000",
  "10001",
  "Infinity",
  "NaN",
  ARABIC_INDIC_THREE,
  "９",
  "9".repeat(1000),
];

describe("parseTitleInterval and isValidTitleInterval", () => {
  it("accepts decimal integers from 1 to 10000", () => {
    expect(parseTitleInterval("1")).toBe(1);
    expect(parseTitleInterval(" 42 ")).toBe(42);
    expect(parseTitleInterval("10000")).toBe(10_000);
    expect(isValidTitleInterval(1)).toBe(true);
    expect(isValidTitleInterval(10_000)).toBe(true);
  });

  it("rejects malformed strings and out-of-range numbers", () => {
    for (const raw of invalidIntervalStrings) {
      expect(parseTitleInterval(raw)).toBeUndefined();
    }
    for (const value of [0, -1, 1.5, 10_001, NaN, Infinity, -Infinity]) {
      expect(isValidTitleInterval(value)).toBe(false);
    }
  });

  it("decides validity for arbitrary integers in the full range", async () => {
    await fc.assert(
      fc.property(fc.integer({ min: -100_000, max: 100_000 }), (value) => {
        expect(isValidTitleInterval(value)).toBe(value >= 1 && value <= 10_000);
        if (value >= 1 && value <= 10_000) {
          expect(parseTitleInterval(String(value))).toBe(value);
        }
      }),
      { numRuns: 3000 },
    );
  });
});

describe("readTitleInterval", () => {
  it("parses valid integers and returns the default for invalid strings", async () => {
    const validArb = fc
      .integer({ min: 1, max: 10_000 })
      .chain((value) =>
        fc.constantFrom(
          String(value),
          ` ${String(value)} `,
          `\t${String(value)}\n`,
          `${NON_BREAKING_SPACE}${String(value)}${NON_BREAKING_SPACE}`,
        ),
      );
    await fc.assert(
      fc.property(validArb, (raw) => {
        expect(readTitleInterval({ PI_TASK_LABEL_INTERVAL: raw })).toBe(
          Number(raw.trim()),
        );
      }),
      { numRuns: 2000 },
    );
    const invalidRawArb = fc.oneof(
      fc.constantFrom(...invalidIntervalStrings),
      fc
        .string({ maxLength: 20, unit: "grapheme" })
        .filter((raw) => parseTitleInterval(raw) === undefined),
    );
    await fc.assert(
      fc.property(invalidRawArb, (raw) => {
        expect(readTitleInterval({ PI_TASK_LABEL_INTERVAL: raw })).toBe(10);
      }),
      { numRuns: 2000 },
    );
  });

  it("handles boundary and numeric edge cases", () => {
    const cases: [string | undefined, number][] = [
      [undefined, 10],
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
      [`${NON_BREAKING_SPACE} 7 ${NON_BREAKING_SPACE}`, 7],
      [ARABIC_INDIC_THREE, 10],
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

describe("readTitlePrefix", () => {
  it("returns the exact configured prefix or an empty string", async () => {
    const rawArb = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 100 }),
      fc.string({ maxLength: 100, unit: "grapheme" }),
      fc.string({ maxLength: 100, unit: "binary" }),
      fc.constantFrom("", "pi: ", "[${x}] ", "🚀 ", "a\nb", "$&{title}"),
    );
    await fc.assert(
      fc.property(rawArb, (raw) => {
        const environment: Environment =
          raw === undefined ? {} : { PI_TASK_LABEL_PREFIX: raw };
        expect(readTitlePrefix(environment)).toBe(raw ?? "");
      }),
      { numRuns: 2000 },
    );
  });

  it("preserves whitespace and punctuation in the prefix", () => {
    expect(readTitlePrefix({})).toBe("");
    expect(readTitlePrefix({ PI_TASK_LABEL_PREFIX: "" })).toBe("");
    expect(readTitlePrefix({ PI_TASK_LABEL_PREFIX: "pi: " })).toBe("pi: ");
    expect(readTitlePrefix({ PI_TASK_LABEL_PREFIX: "[${x}] " })).toBe(
      "[${x}] ",
    );
    expect(readTitlePrefix({ PI_TASK_LABEL_PREFIX: "  " })).toBe("  ");
    expect(readTitlePrefix({ PI_TASK_LABEL_PREFIX: "🚀 " })).toBe("🚀 ");
  });
});

describe("isDueTurn", () => {
  it("matches the zero-and-multiples rule for safe turn indices", async () => {
    await fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 1, max: 10_000 }),
        (turnIndex, interval) => {
          expect(isDueTurn(turnIndex, interval)).toBe(
            turnIndex === 0 || turnIndex % interval === 0,
          );
        },
      ),
      { numRuns: 3000 },
    );
  });

  it("rejects invalid turn indices and intervals", () => {
    expect(isDueTurn(0, 10)).toBe(true);
    expect(isDueTurn(10, 10)).toBe(true);
    expect(isDueTurn(9, 10)).toBe(false);
    expect(isDueTurn(1, 1)).toBe(true);
    expect(isDueTurn(-10, 10)).toBe(false);
    expect(isDueTurn(-0, 10)).toBe(true);
    expect(isDueTurn(NaN, 10)).toBe(false);
    expect(isDueTurn(Infinity, 10)).toBe(false);
    expect(isDueTurn(1.5, 10)).toBe(false);
    expect(isDueTurn(Number.MAX_SAFE_INTEGER + 2, 10)).toBe(false);
    expect(isDueTurn(0, 0)).toBe(true);
    expect(isDueTurn(10, 0)).toBe(false);
    expect(isDueTurn(10, -5)).toBe(false);
    expect(isDueTurn(10, NaN)).toBe(false);
    expect(isDueTurn(10, 2.5)).toBe(false);
    expect(isDueTurn(10, Infinity)).toBe(false);
    expect(isDueTurn(10, Number.MAX_SAFE_INTEGER + 2)).toBe(false);
  });
});

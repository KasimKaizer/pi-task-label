import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import * as fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONFIG_FILE_NAME,
  defaultTaskLabelConfigPath,
  loadTaskLabelConfig,
  normalizeTaskLabelConfig,
  parseTaskLabelConfig,
  resolveTaskLabelSettings,
  saveTaskLabelConfig,
  serializeTaskLabelConfig,
  type TaskLabelConfig,
} from "../src/config";

const UTF8_BOM = String.fromCodePoint(65_279);
const temporaryDirectories: string[] = [];

function createTemporaryDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), "pi-task-label-config-"));
  temporaryDirectories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true });
  }
  vi.restoreAllMocks();
});

function isIndependentInterval(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 1 &&
    value <= 10_000
  );
}

function expectedParsedConfig(value: unknown): TaskLabelConfig {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const expected: TaskLabelConfig = {};
  if (typeof record["prefix"] === "string") {
    expected.prefix = record["prefix"];
  }
  if (isIndependentInterval(record["interval"])) {
    expected.interval = record["interval"];
  }
  return expected;
}

function expectedNormalizedConfig(value: unknown): TaskLabelConfig {
  const parsed = expectedParsedConfig(value);
  const expected: TaskLabelConfig = {};
  if (parsed.prefix !== undefined && parsed.prefix !== "") {
    expected.prefix = parsed.prefix;
  }
  if (parsed.interval !== undefined && parsed.interval !== 10) {
    expected.interval = parsed.interval;
  }
  return expected;
}

const intervalValueArb = fc.oneof(
  fc.integer({ min: -10, max: 10_200 }),
  fc.integer(),
  fc.double({ noNaN: false }),
  fc.constant(-0),
  fc.constant(-Infinity),
  fc.constant(Infinity),
  fc.constant(NaN),
  fc.string({ maxLength: 20 }),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
);
const prefixValueArb = fc.oneof(
  fc.string({ maxLength: 80 }),
  fc.string({ maxLength: 80, unit: "grapheme" }),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
);
const configRecordArb = fc.record(
  {
    prefix: prefixValueArb,
    interval: intervalValueArb,
    ignored: fc.string({ maxLength: 10 }),
  },
  { requiredKeys: [] },
);
const arbitraryJsonArb = fc.oneof(
  fc.constant(undefined),
  fc.constant(null),
  fc.boolean(),
  fc.integer(),
  fc.double(),
  fc.string({ maxLength: 80 }),
  fc.array(fc.anything(), { maxLength: 5 }),
  configRecordArb,
);

describe("parseTaskLabelConfig", () => {
  it("preserves valid fields and drops everything else for arbitrary JSON values", async () => {
    await fc.assert(
      fc.property(arbitraryJsonArb, (value) => {
        const parsed = parseTaskLabelConfig(value);
        expect(parsed).toEqual(expectedParsedConfig(value));
      }),
      { numRuns: 3000 },
    );
  });

  it("accepts boundary values and rejects malformed records", () => {
    expect(parseTaskLabelConfig({ prefix: "", interval: 1 })).toEqual({
      prefix: "",
      interval: 1,
    });
    expect(parseTaskLabelConfig({ prefix: "pi: ", interval: 10_000 })).toEqual({
      prefix: "pi: ",
      interval: 10_000,
    });
    expect(parseTaskLabelConfig({ prefix: 4, interval: 0 })).toEqual({});
    expect(parseTaskLabelConfig({ interval: 10_001 })).toEqual({});
    expect(parseTaskLabelConfig({ interval: 2.5 })).toEqual({});
    expect(parseTaskLabelConfig({ interval: "5" })).toEqual({});
    expect(parseTaskLabelConfig({ prefix: null, interval: [] })).toEqual({});
    expect(parseTaskLabelConfig(["prefix"])).toEqual({});
    expect(parseTaskLabelConfig(undefined)).toEqual({});
    expect(parseTaskLabelConfig("text")).toEqual({});
    expect(
      parseTaskLabelConfig({ prefix: UTF8_BOM + "pi: ", interval: 3 }),
    ).toEqual({
      prefix: UTF8_BOM + "pi: ",
      interval: 3,
    });
  });
});

describe("normalizeTaskLabelConfig and serialization", () => {
  it("drops defaults, invalid fields, and unknown keys for arbitrary records", async () => {
    await fc.assert(
      fc.property(configRecordArb, (config) => {
        const normalized = normalizeTaskLabelConfig(
          config as unknown as TaskLabelConfig,
        );
        expect(normalized).toEqual(expectedNormalizedConfig(config));
        expect(normalizeTaskLabelConfig(normalized)).toEqual(normalized);
      }),
      { numRuns: 3000 },
    );
  });

  it("explicitly drops default and invalid values", () => {
    expect(
      normalizeTaskLabelConfig({
        prefix: "",
        interval: 10,
      }),
    ).toEqual({});
    expect(
      normalizeTaskLabelConfig({
        prefix: "pi: ",
        interval: 0,
      }),
    ).toEqual({ prefix: "pi: " });
    expect(normalizeTaskLabelConfig({ interval: 10_001 })).toEqual({});
  });

  it("round-trips normalized configuration through JSON with a trailing newline", async () => {
    const prefixArb = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 100 }),
      fc.string({ maxLength: 100, unit: "grapheme" }),
      fc.string({ maxLength: 100, unit: "binary" }),
    );
    const intervalArb = fc.oneof(
      fc.constant(undefined),
      fc.constant(10),
      fc.integer({ min: 1, max: 10_000 }),
      fc.integer({ min: -5, max: 0 }),
    );
    await fc.assert(
      fc.property(prefixArb, intervalArb, (prefix, interval) => {
        const input: TaskLabelConfig = {
          ...(prefix !== undefined && { prefix }),
          ...(interval !== undefined && { interval }),
        };
        const serialized = serializeTaskLabelConfig(input);
        expect(serialized.endsWith("\n")).toBe(true);
        const parsed: unknown = JSON.parse(serialized);
        expect(parsed).toEqual(expectedNormalizedConfig(input));
      }),
      { numRuns: 2000 },
    );
  });

  it("writes a normalized JSON file and creates missing directories", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "nested", "pi-task-label.json");
    saveTaskLabelConfig(filePath, { prefix: "pi: ", interval: 5 });
    expect(readFileSync(filePath, "utf8")).toBe(
      '{\n  "prefix": "pi: ",\n  "interval": 5\n}\n',
    );
    expect(loadTaskLabelConfig(filePath)).toEqual({
      prefix: "pi: ",
      interval: 5,
    });
  });

  it("omits defaults when saving and overwrites existing files", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "pi-task-label.json");
    writeFileSync(filePath, '{"prefix":"old"}\n', "utf8");
    saveTaskLabelConfig(filePath, {
      prefix: "",
      interval: 10,
    });
    expect(readFileSync(filePath, "utf8")).toBe("{}\n");
  });

  it("leaves no temporary file when a save fails", () => {
    const directory = createTemporaryDirectory();
    const targetDirectory = path.join(directory, "target");
    mkdirSync(targetDirectory);
    expect(() => {
      saveTaskLabelConfig(targetDirectory, { prefix: "new: " });
    }).toThrow();
    expect(readdirSync(directory)).toEqual(["target"]);

    const parentFile = path.join(directory, "not-a-directory");
    writeFileSync(parentFile, "file", "utf8");
    expect(() => {
      saveTaskLabelConfig(path.join(parentFile, "config.json"), {});
    }).toThrow();
    expect(readFileSync(parentFile, "utf8")).toBe("file");
    expect(readdirSync(directory)).toEqual(["not-a-directory", "target"]);
  });
});

describe("loadTaskLabelConfig", () => {
  it("returns an empty config when no path is configured", () => {
    expect(loadTaskLabelConfig(undefined)).toEqual({});
  });

  it("silently handles a missing file", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const directory = createTemporaryDirectory();
    expect(loadTaskLabelConfig(path.join(directory, "missing.json"))).toEqual(
      {},
    );
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("parses valid files, strips a UTF-8 BOM, and ignores unknown keys", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "pi-task-label.json");
    writeFileSync(
      filePath,
      UTF8_BOM + JSON.stringify({ prefix: "pi: ", interval: 4, extra: true }),
      "utf8",
    );
    expect(loadTaskLabelConfig(filePath)).toEqual({
      prefix: "pi: ",
      interval: 4,
    });
  });

  it("returns an empty config for primitive and array JSON values", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "pi-task-label.json");
    for (const content of ["null", "[]", '"text"', "42", "true"]) {
      writeFileSync(filePath, content, "utf8");
      expect(loadTaskLabelConfig(filePath)).toEqual({});
    }
  });

  it("returns an empty config for empty files and filters invalid fields", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "pi-task-label.json");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    writeFileSync(filePath, "", "utf8");
    expect(loadTaskLabelConfig(filePath)).toEqual({});
    expect(consoleError).toHaveBeenCalledWith(
      "[task-label] config parse failed:",
      expect.anything(),
    );
    consoleError.mockClear();

    writeFileSync(
      filePath,
      JSON.stringify({ prefix: 123, interval: 0 }),
      "utf8",
    );
    expect(loadTaskLabelConfig(filePath)).toEqual({});
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("logs malformed JSON and falls back to an empty config", () => {
    const directory = createTemporaryDirectory();
    const filePath = path.join(directory, "pi-task-label.json");
    writeFileSync(filePath, "{not json", "utf8");
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    expect(loadTaskLabelConfig(filePath)).toEqual({});
    expect(consoleError).toHaveBeenCalledWith(
      "[task-label] config parse failed:",
      expect.anything(),
    );
  });

  it("logs unreadable paths and falls back to an empty config", () => {
    const directory = createTemporaryDirectory();
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    expect(loadTaskLabelConfig(directory)).toEqual({});
    expect(consoleError).toHaveBeenCalledWith(
      "[task-label] config read failed:",
      expect.anything(),
    );

    consoleError.mockClear();
    const filePath = path.join(directory, "not-a-directory");
    writeFileSync(filePath, "file", "utf8");
    expect(loadTaskLabelConfig(path.join(filePath, "config.json"))).toEqual({});
    expect(consoleError).toHaveBeenCalledWith(
      "[task-label] config read failed:",
      expect.anything(),
    );
  });
});

describe("resolveTaskLabelSettings", () => {
  it("uses defaults when nothing is configured", () => {
    expect(resolveTaskLabelSettings()).toEqual({ prefix: "", interval: 10 });
    expect(
      resolveTaskLabelSettings({ environment: { PI_TASK_LABEL_PREFIX: "" } }),
    ).toEqual({ prefix: "", interval: 10 });
  });

  it("follows the documented prefix precedence order", () => {
    expect(
      resolveTaskLabelSettings({ config: { prefix: "config: " } }),
    ).toEqual({ prefix: "config: ", interval: 10 });
    expect(
      resolveTaskLabelSettings({
        config: { prefix: "config: " },
        environment: { PI_TASK_LABEL_PREFIX: "env: " },
      }),
    ).toEqual({ prefix: "env: ", interval: 10 });
    expect(
      resolveTaskLabelSettings({
        config: { prefix: "config: " },
        environment: { PI_TASK_LABEL_PREFIX: "env: " },
        prefix: "option: ",
      }),
    ).toEqual({ prefix: "option: ", interval: 10 });
    expect(
      resolveTaskLabelSettings({
        config: { prefix: "config: " },
        environment: { PI_TASK_LABEL_PREFIX: "env: " },
        prefix: "",
      }),
    ).toEqual({ prefix: "", interval: 10 });
    expect(
      resolveTaskLabelSettings({
        config: { prefix: "config: " },
        environment: { PI_TASK_LABEL_PREFIX: "env: " },
      }),
    ).toEqual({ prefix: "env: ", interval: 10 });
  });

  it("follows the documented interval precedence order", () => {
    expect(resolveTaskLabelSettings({ config: { interval: 3 } })).toEqual({
      prefix: "",
      interval: 3,
    });
    expect(
      resolveTaskLabelSettings({
        config: { interval: 3 },
        environment: { PI_TASK_LABEL_INTERVAL: "4" },
      }),
    ).toEqual({ prefix: "", interval: 4 });
    expect(
      resolveTaskLabelSettings({
        config: { interval: 3 },
        environment: { PI_TASK_LABEL_INTERVAL: "4" },
        interval: 5,
      }),
    ).toEqual({ prefix: "", interval: 5 });
    expect(
      resolveTaskLabelSettings({
        config: { interval: 3 },
        environment: { PI_TASK_LABEL_INTERVAL: " " },
      }),
    ).toEqual({ prefix: "", interval: 3 });
    expect(
      resolveTaskLabelSettings({
        config: { interval: 3 },
        environment: { PI_TASK_LABEL_INTERVAL: "4" },
        interval: 0,
      }),
    ).toEqual({ prefix: "", interval: 4 });
    expect(resolveTaskLabelSettings({ config: { interval: 0 } })).toEqual({
      prefix: "",
      interval: 10,
    });
  });

  it("validates interval inputs across arbitrary values", async () => {
    const optionalIntervalArb = fc.oneof(
      fc.constant(undefined),
      intervalValueArb,
    );
    const environmentIntervalArb = fc.oneof(
      fc.constant(undefined),
      fc.string({ maxLength: 15 }),
      fc.integer({ min: -10, max: 10_200 }),
    );
    await fc.assert(
      fc.property(
        optionalIntervalArb,
        environmentIntervalArb,
        optionalIntervalArb,
        (rawConfigInterval, rawEnvironmentInterval, rawOptionInterval) => {
          const config =
            typeof rawConfigInterval === "number"
              ? { interval: rawConfigInterval }
              : {};
          const environment =
            typeof rawEnvironmentInterval === "string"
              ? { PI_TASK_LABEL_INTERVAL: rawEnvironmentInterval }
              : {};
          const options =
            typeof rawOptionInterval === "number"
              ? { interval: rawOptionInterval }
              : {};
          const settings = resolveTaskLabelSettings({
            config,
            environment,
            ...options,
          });

          let expected = 10;
          if (isIndependentInterval(rawConfigInterval)) {
            expected = rawConfigInterval;
          }
          if (typeof rawEnvironmentInterval === "string") {
            const trimmed = rawEnvironmentInterval.trim();
            if (/^[1-9]\d*$/u.test(trimmed)) {
              const parsed = Number(trimmed);
              if (isIndependentInterval(parsed)) {
                expected = parsed;
              }
            }
          }
          if (isIndependentInterval(rawOptionInterval)) {
            expected = rawOptionInterval;
          }
          expect(settings).toEqual({ prefix: "", interval: expected });
        },
      ),
      { numRuns: 3000 },
    );
  });

  it("accepts boundary intervals and rejects malformed ones", () => {
    expect(resolveTaskLabelSettings({ config: { interval: 1 } }).interval).toBe(
      1,
    );
    expect(
      resolveTaskLabelSettings({ config: { interval: 10_000 } }).interval,
    ).toBe(10_000);
    expect(
      resolveTaskLabelSettings({ environment: { PI_TASK_LABEL_INTERVAL: "1" } })
        .interval,
    ).toBe(1);
    expect(
      resolveTaskLabelSettings({
        environment: { PI_TASK_LABEL_INTERVAL: "10000" },
      }).interval,
    ).toBe(10_000);
    for (const invalid of ["0", "10001", "1.5", "-1", "", " ", "1e3"]) {
      const settings = resolveTaskLabelSettings({
        config: { interval: 7 },
        environment: { PI_TASK_LABEL_INTERVAL: invalid },
      });
      expect(settings.interval).toBe(7);
    }
    expect(
      resolveTaskLabelSettings({
        environment: { PI_TASK_LABEL_INTERVAL: " \t2\n" },
      }).interval,
    ).toBe(2);
  });
});

describe("defaultTaskLabelConfigPath", () => {
  it("equals the Pi agent extensions path", () => {
    expect(defaultTaskLabelConfigPath()).toBe(
      path.join(getAgentDir(), "extensions", CONFIG_FILE_NAME),
    );
  });

  it("reads PI_CODING_AGENT_DIR at call time", () => {
    const directory = createTemporaryDirectory();
    const original = process.env["PI_CODING_AGENT_DIR"];
    try {
      process.env["PI_CODING_AGENT_DIR"] = directory;
      expect(defaultTaskLabelConfigPath()).toBe(
        path.join(directory, "extensions", CONFIG_FILE_NAME),
      );
    } finally {
      if (original === undefined) {
        Reflect.deleteProperty(process.env, "PI_CODING_AGENT_DIR");
      } else {
        process.env["PI_CODING_AGENT_DIR"] = original;
      }
    }
  });
});

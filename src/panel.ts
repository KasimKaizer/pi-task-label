import type { ExtensionAPI, Theme } from "@earendil-works/pi-coding-agent";
import {
  Input,
  SettingsList,
  truncateToWidth,
  type Component,
  type Focusable,
  type SettingItem,
  type SettingsListTheme,
} from "@earendil-works/pi-tui";
import type { TaskLabelSettings } from "./config";
import { MAX_TITLE_INTERVAL, parseTitleInterval } from "./options";

export const TASK_LABEL_COMMAND = "task-label";
export type TaskLabelSettingKey = keyof TaskLabelSettings;

function isControlCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  return (code >= 0 && code <= 31) || (code >= 127 && code <= 159);
}

export function escapeControlCharacters(value: string): string {
  let result = "";
  for (let index = 0; index < value.length; index += 1) {
    const character = value.charAt(index);
    if (isControlCharacter(character)) {
      result += String.raw`\x${(character.codePointAt(0) ?? 0)
        .toString(16)
        .padStart(2, "0")}`;
    } else {
      result += character;
    }
  }
  return result;
}

export function hasControlCharacters(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    if (isControlCharacter(value.charAt(index))) {
      return true;
    }
  }
  return false;
}

export function formatPrefixDisplay(prefix: string): string {
  return prefix.length === 0 ? "(none)" : JSON.stringify(prefix);
}

export function formatIntervalDisplay(interval: number): string {
  return interval === 1 ? "1 turn" : `${String(interval)} turns`;
}

interface TextInputSubmenuOptions {
  done: (value?: string) => void;
  hint: string;
  initialValue: string;
  placeholder: string;
  theme: Theme;
  title: string;
  validate: (value: string) => string | undefined;
}

function createTextInputSubmenu(
  options: TextInputSubmenuOptions,
): Component & Focusable {
  const { done, hint, theme, title, validate } = options;
  const initialValue = options.initialValue;
  const initialDisplayValue = escapeControlCharacters(initialValue);
  const input = new Input({ prompt: "> ", placeholder: options.placeholder });
  input.setValue(initialDisplayValue);
  input.focused = true;
  let errorMessage: string | undefined;

  input.onSubmit = (displayValue) => {
    const isUnchanged = displayValue === initialDisplayValue;
    const value = isUnchanged ? initialValue : displayValue;
    const validationError = isUnchanged ? undefined : validate(value);
    if (validationError !== undefined) {
      errorMessage = validationError;
      return;
    }
    done(value);
  };
  input.onEscape = () => {
    done();
  };

  return {
    get focused() {
      return input.focused;
    },
    set focused(value: boolean) {
      input.focused = value;
    },
    handleInput(data) {
      const previousValue = input.getValue();
      input.handleInput(data);
      if (errorMessage !== undefined && input.getValue() !== previousValue) {
        errorMessage = undefined;
      }
    },
    handleMouse(event) {
      return input.handleMouse(event);
    },
    invalidate() {
      input.invalidate();
    },
    render(width) {
      const lines = [
        theme.fg("accent", theme.bold(title)),
        ...input.render(width),
        theme.fg(
          errorMessage === undefined ? "dim" : "error",
          errorMessage ?? hint,
        ),
      ];
      return lines.map((line) => truncateToWidth(line, width));
    },
  };
}

function createSettingsListTheme(theme: Theme): SettingsListTheme {
  return {
    label: (text, selected) => (selected ? theme.fg("accent", text) : text),
    value: (text, selected) => theme.fg(selected ? "accent" : "muted", text),
    description: (text) => theme.fg("dim", text),
    cursor: theme.fg("accent", "→ "),
    hint: (text) => theme.fg("dim", text),
  };
}

export interface TaskLabelPanelOptions {
  configPath: string | undefined;
  done: () => void;
  environmentOverrides?: readonly TaskLabelSettingKey[];
  requestRender: () => void;
  saveSettings: (
    settings: TaskLabelSettings,
    setting: TaskLabelSettingKey,
  ) => void;
  settings: TaskLabelSettings;
  theme: Theme;
}

export function createTaskLabelPanel(
  options: TaskLabelPanelOptions,
): Component {
  const { configPath, done, requestRender, saveSettings, theme } = options;
  const environmentOverrides = options.environmentOverrides ?? [];
  const intervalMessage = `Use a whole number from 1 to ${String(MAX_TITLE_INTERVAL)}.`;
  let current = options.settings;
  let errorMessage: string | undefined;
  const state: { list: SettingsList | undefined } = { list: undefined };

  const updateDisplayedValues = (): void => {
    state.list?.updateValue("prefix", formatPrefixDisplay(current.prefix));
    state.list?.updateValue(
      "interval",
      formatIntervalDisplay(current.interval),
    );
  };

  const handleChange = (id: string, newValue: string): void => {
    let next: TaskLabelSettings;
    let setting: TaskLabelSettingKey;
    if (id === "prefix") {
      setting = "prefix";
      next = { ...current, prefix: newValue };
    } else if (id === "interval") {
      setting = "interval";
      const parsed = parseTitleInterval(newValue);
      if (parsed === undefined) {
        errorMessage = intervalMessage;
        updateDisplayedValues();
        return;
      }
      next = { ...current, interval: parsed };
    } else {
      return;
    }

    try {
      saveSettings(next, setting);
    } catch (error: unknown) {
      errorMessage =
        "Could not save settings: " +
        (error instanceof Error ? error.message : String(error));
      updateDisplayedValues();
      return;
    }
    current = next;
    errorMessage = undefined;
    updateDisplayedValues();
  };

  const closeSubmenu = (submenuDone: (value?: string) => void) => {
    return (value?: string): void => {
      if (value === undefined) {
        errorMessage = undefined;
      }
      submenuDone(value);
    };
  };

  const items: SettingItem[] = [
    {
      id: "prefix",
      label: "Prefix",
      description:
        "Literal text placed before each generated label. Leave empty for none.",
      currentValue: formatPrefixDisplay(current.prefix),
      submenu: (_currentValue, submenuDone) =>
        createTextInputSubmenu({
          done: closeSubmenu(submenuDone),
          hint: "Enter to save, Esc to cancel",
          initialValue: current.prefix,
          placeholder: "(none)",
          theme,
          title: "Prefix",
          validate: (value) =>
            hasControlCharacters(value)
              ? "Prefix cannot contain control characters."
              : undefined,
        }),
    },
    {
      id: "interval",
      label: "Update every",
      description: `Turns between label updates. Turn 0 always updates. Use 1 to ${String(MAX_TITLE_INTERVAL)}.`,
      currentValue: formatIntervalDisplay(current.interval),
      submenu: (_currentValue, submenuDone) =>
        createTextInputSubmenu({
          done: closeSubmenu(submenuDone),
          hint: "Enter to save, Esc to cancel",
          initialValue: String(current.interval),
          placeholder: String(current.interval),
          theme,
          title: "Update every (turns)",
          validate: (value) =>
            parseTitleInterval(value) === undefined
              ? intervalMessage
              : undefined,
        }),
    },
  ];

  const list = new SettingsList(
    items,
    Math.min(items.length + 2, 15),
    createSettingsListTheme(theme),
    handleChange,
    done,
  );
  state.list = list;

  return {
    capturesViewportInput: list.capturesViewportInput,
    handleInput(data) {
      list.handleInput(data);
      requestRender();
    },
    handleMouse(event) {
      return list.handleMouse(event);
    },
    invalidate() {
      list.invalidate();
    },
    render(width) {
      const header = [
        theme.fg("accent", theme.bold("Task label settings")),
        theme.fg(
          "dim",
          configPath === undefined
            ? "Changes apply to this Pi session."
            : "Changes save to the Pi agent directory and apply to later label updates.",
        ),
      ];
      if (environmentOverrides.length > 0) {
        header.push(
          theme.fg(
            "dim",
            `Environment variables override ${environmentOverrides.join(" and ")} at startup.`,
          ),
        );
      }
      if (errorMessage !== undefined) {
        header.push("", theme.fg("error", errorMessage));
      }
      return [...header, "", ...list.render(width)].map((line) =>
        truncateToWidth(line, width),
      );
    },
  };
}

export interface TaskLabelCommandOptions {
  configPath: string | undefined;
  environmentOverrides?: readonly TaskLabelSettingKey[];
  getSettings: () => TaskLabelSettings;
  saveSettings: (
    settings: TaskLabelSettings,
    setting: TaskLabelSettingKey,
  ) => void;
}

export function registerTaskLabelCommand(
  pi: ExtensionAPI,
  options: TaskLabelCommandOptions,
): void {
  pi.registerCommand(TASK_LABEL_COMMAND, {
    description: "Configure task label prefix and update interval",
    handler: async (_arguments, context) => {
      if (context.mode !== "tui") {
        context.ui.notify("/task-label requires TUI mode", "error");
        return;
      }
      await context.ui.custom<undefined>((tui, theme, _keybindings, done) =>
        createTaskLabelPanel({
          configPath: options.configPath,
          done: () => {
            done(undefined);
          },
          ...(options.environmentOverrides !== undefined && {
            environmentOverrides: options.environmentOverrides,
          }),
          requestRender: () => {
            tui.requestRender();
          },
          saveSettings: options.saveSettings,
          settings: options.getSettings(),
          theme,
        }),
      );
    },
  });
}

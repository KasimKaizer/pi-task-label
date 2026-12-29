import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerTaskLabel } from "./extension";

export default function taskLabelPlugin(pi: ExtensionAPI): void {
  registerTaskLabel(pi);
}

export { registerTaskLabel, type TaskLabelOptions } from "./extension";
export {
  CONFIG_FILE_NAME,
  defaultTaskLabelConfigPath,
  loadTaskLabelConfig,
  normalizeTaskLabelConfig,
  parseTaskLabelConfig,
  resolveTaskLabelSettings,
  saveTaskLabelConfig,
  serializeTaskLabelConfig,
  type ResolveTaskLabelSettingsInput,
  type TaskLabelConfig,
  type TaskLabelSettings,
} from "./config";
export {
  MAX_TITLE_CHARS,
  MAX_WORD_CHARS,
  SYSTEM_PROMPT,
  buildTitlePrompt,
  buildTranscript,
  formatTitle,
  normalizeTitle,
} from "./label";
export {
  DEFAULT_TITLE_INTERVAL,
  DEFAULT_TITLE_PREFIX,
  MAX_TITLE_INTERVAL,
  isDueTurn,
  isValidTitleInterval,
  parseTitleInterval,
  readTitleInterval,
  readTitlePrefix,
  type Environment,
} from "./options";
export {
  TASK_LABEL_COMMAND,
  createTaskLabelPanel,
  escapeControlCharacters,
  formatIntervalDisplay,
  formatPrefixDisplay,
  hasControlCharacters,
  registerTaskLabelCommand,
  type TaskLabelCommandOptions,
  type TaskLabelPanelOptions,
  type TaskLabelSettingKey,
} from "./panel";
export {
  REX_TIMEOUT_MS,
  TITLE_COMMAND_TIMEOUT_MS,
  TITLE_PLACEHOLDER,
  applyTitle,
  buildTitleCommand,
  canUpdateTitle,
  getTitleCommandError,
  resolveRexCommand,
  selectTitleTarget,
  tokenizeTitleCommand,
  type TitleCommandInvocation,
  type TitleTarget,
} from "./rename";

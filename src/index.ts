import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { registerTaskLabel } from "./extension";

export default function taskLabelPlugin(pi: ExtensionAPI): void {
  registerTaskLabel(pi);
}

export { registerTaskLabel, type TaskLabelOptions } from "./extension";
export {
  MAX_TITLE_CHARS,
  MAX_WORD_CHARS,
  SYSTEM_PROMPT,
  buildTitlePrompt,
  buildTranscript,
  normalizeTitle,
} from "./label";

import path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { Environment } from "./options";

export const REX_TIMEOUT_MS = 10_000;

export function resolveRexCommand(environment: Environment): string {
  const binDirectory = environment["REX_BIN_DIR"];
  return binDirectory ? path.join(binDirectory, "rex") : "rex";
}

export function canUpdateTitle(
  context: Pick<ExtensionContext, "hasUI">,
  environment: Environment,
): boolean {
  return Boolean(environment["REX_BLOCK"]) || context.hasUI;
}

export async function applyTitle(
  pi: Pick<ExtensionAPI, "exec">,
  context: Pick<ExtensionContext, "ui">,
  title: string,
  environment: Environment,
  signal: AbortSignal,
): Promise<void> {
  if (environment["REX_BLOCK"]) {
    const result = await pi.exec(
      resolveRexCommand(environment),
      ["window", "rename", title],
      {
        signal,
        timeout: REX_TIMEOUT_MS,
      },
    );
    if (result.code !== 0) {
      throw new Error("rex rename failed: " + result.stderr.trim());
    }
    return;
  }
  context.ui.setTitle(title);
}

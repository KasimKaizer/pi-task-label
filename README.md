# pi-task-label

`pi-task-label` is a [Pi](https://pi.dev) extension that generates a short task label out of band and updates the terminal title.
It sends a separate request through `context.modelRegistry.streamSimple` with `cacheRetention: "none"`, `disableContinuation: true`, and a fresh UUID `sessionId`.
The request stays outside the main session and adds zero turns to the agent loop.

The extension can prepend a literal prefix to each generated label before it sends the title to the target.
It selects one title target in this order: `PI_TASK_LABEL_COMMAND`, `REX_BLOCK`, `context.ui.setTitle`, or none.

The extension requires Node.js `>=22.19.0`.

## Install and remove

Install the extension from npm with Pi.

```sh
pi install npm:pi-task-label
```

Remove the extension with Pi.

```sh
pi remove npm:pi-task-label
```

## Environment variables

The extension reads these environment variables.

| Variable                 | Default | Accepted values                                                                      | Effect                                                                                                                                       |
| ------------------------ | ------- | ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `PI_TASK_LABEL_PREFIX`   | `""`    | Any string, including an empty string                                                | Literal text placed before each generated label. Overrides `prefix` in the config file.                                                      |
| `PI_TASK_LABEL_INTERVAL` | `10`    | Trimmed integer from `1` to `10000` with no leading zero, sign, decimal, or exponent | Sets the turn interval after turn index `0`. Overrides `interval` in the config file when valid. Invalid values use the config file or `10`. |
| `PI_TASK_LABEL_COMMAND`  | Unset   | Any non-blank command template                                                       | Runs the parsed command through `pi.exec` as the title target. Overrides `REX_BLOCK` and `context.ui.setTitle`.                              |
| `REX_BLOCK`              | Unset   | Any string with non-whitespace characters                                            | Selects `rex window rename -- <title>` through `pi.exec` when `PI_TASK_LABEL_COMMAND` is unset or blank.                                     |
| `REX_BIN_DIR`            | Unset   | Directory path with non-whitespace characters                                        | Resolves the Rex binary as `path.join(REX_BIN_DIR, "rex")` when `REX_BLOCK` is selected. Unset or blank values use `rex`.                    |

[Rex](https://github.com/KasimKaizer/rex) panes set `REX_BLOCK` and `REX_BIN_DIR`.
Leave `PI_TASK_LABEL_COMMAND` and `REX_BLOCK` unset or blank to use `context.ui.setTitle`.

## Configuration file

By default, the extension reads and writes `<agent-dir>/extensions/pi-task-label.json`.
The agent directory comes from `PI_CODING_AGENT_DIR` when set, or `~/.pi/agent` otherwise.

The file stores a JSON object with these optional fields.

| Field      | Type    | Default | Accepted values                  |
| ---------- | ------- | ------- | -------------------------------- |
| `prefix`   | String  | `""`    | Any string                       |
| `interval` | Integer | `10`    | Safe integer from `1` to `10000` |

These rules govern how the extension loads and saves the config file:

- The extension strips a leading UTF-8 BOM before it parses JSON.
- The extension ignores unknown keys and invalid field values.
- A missing file produces an empty config with no log message.
- A read error logs `[task-label] config read failed:` with `console.error` and falls back to defaults.
- A JSON parse error logs `[task-label] config parse failed:` with `console.error` and falls back to defaults.
- When saving, the extension omits fields equal to their defaults. It writes 2-space indented JSON with a trailing newline and creates missing parent directories.
- When saving, the extension writes to a temporary file in the same directory and renames it into place. If the save fails, it removes the temporary file and throws.

At startup, the extension resolves `prefix` and `interval` in this order, from highest precedence to lowest:

1. Programmatic `registerTaskLabel` options. The `prefix` option applies when defined, and the `interval` option applies when defined and valid.
2. Environment variables. `PI_TASK_LABEL_PREFIX` applies when defined, and `PI_TASK_LABEL_INTERVAL` applies when defined and valid.
3. Config file values. `prefix` applies when it is a string, and `interval` applies when it is a valid integer from `1` to `10000`.
4. Defaults. `prefix` defaults to `""`, and `interval` defaults to `10`.

## Command

The extension registers `/task-label` with the description `Configure task label prefix and update interval`.
It requires TUI mode.
In other modes, it calls `context.ui.notify` with `/task-label requires TUI mode` as an error and returns.

In TUI mode, `/task-label` opens the **Task label settings** panel with these items and keys:

- **Prefix** edits the literal prefix placed before each generated label. Empty values display as `(none)`. Non-empty values display JSON-quoted. Validation rejects control characters with code points `0` to `31` or `127` to `159`. Existing control characters display as `\xNN` escapes, and submitting that text unchanged preserves the original value.
- **Update every** edits the turn interval. Values display as `1 turn` or `<n> turns`. Validation accepts a trimmed integer from `1` to `10000` with no leading zero, sign, decimal, or exponent.
- **Enter** opens an item or saves an edited value. **Esc** cancels an edit or closes the panel.

Changes take effect on later label updates in the current session.
Unless `persistSettings` is `false`, changes also save to `<agent-dir>/extensions/pi-task-label.json`.
If a save fails, the panel keeps the previous values and shows `Could not save settings: <message>`.
If `PI_TASK_LABEL_PREFIX` or `PI_TASK_LABEL_INTERVAL` is defined at startup, the panel header notes that environment variables override those settings at startup.

## Title target

On each due turn, the extension selects one title target in this order.

| Priority | Condition                                    | Target    | Action                                                                          |
| -------- | -------------------------------------------- | --------- | ------------------------------------------------------------------------------- |
| 1        | `PI_TASK_LABEL_COMMAND` is set and non-blank | `command` | Runs the tokenized command through `pi.exec` with a 10-second timeout.          |
| 2        | `REX_BLOCK` is set and non-blank             | `rex`     | Runs `rex window rename -- <title>` through `pi.exec` with a 10-second timeout. |
| 3        | `context.hasUI` is `true`                    | `ui`      | Calls `context.ui.setTitle(<title>)`.                                           |
| 4        | None of the above                            | `none`    | Skips the turn before it calls the model.                                       |

Both `pi.exec` targets receive the request `AbortSignal`.
A non-zero exit code throws `title command failed: <detail>` for `command` or `rex rename failed: <detail>` for `rex`.
The `<detail>` string is trimmed stderr, `timed out` when `result.killed` is `true`, or `exit code <code>` otherwise.

## Custom command parsing

The extension runs `PI_TASK_LABEL_COMMAND` directly through `pi.exec`, not through a shell.
Shell operators such as `;`, `|`, `&&`, and `$(...)` stay literal arguments.

These rules govern tokenization and `{title}` replacement:

- Tokens split on whitespace. Adjacent quoted and unquoted segments join into one token.
- Single quotes keep every character literal until the closing `'`.
- Inside double quotes, backslash escapes only `"`, `\`, `$`, `` ` ``, and newline. A backslash before a newline removes both characters, and all other backslashes stay literal.
- Outside quotes, backslash escapes the next character literally.
- Empty quotes (`""` or `''`) produce an empty argument token.
- Unterminated quotes, trailing backslashes, empty token lists, or an empty command token fail with `invalid PI_TASK_LABEL_COMMAND`.
- The extension replaces `{title}` only in argument tokens, not in the command token.
- It replaces every `{title}` occurrence in argument tokens with the literal prefixed title and does not treat `$` sequences as replacement patterns.
- If no argument token contains `{title}`, it appends the prefixed title as the last argument.

For example, `tmux rename-window -- {title}` runs `tmux` with arguments `["rename-window", "--", "<title>"]`.
`my-title-setter` runs `my-title-setter` with arguments `["<title>"]`.

## Title format and limits

Generated labels contain 2 to 4 lowercase ASCII alphanumeric words joined by hyphens, for example `fix-login-redirect`.
The applied title is `prefix + label` with no automatic separator.
Later prompts receive only the unprefixed label, or `(none)` before the first applied label.

The `normalizeTitle` function processes model output with these rules:

- It splits input into lines. It drops empty lines and standalone Markdown code fence lines.
- It strips inline code fences. It replaces `` ` ``, `"`, `'`, `*`, `_`, and `~` characters with spaces.
- It lowercases text and removes leading `title`, `tab title`, `label`, `task`, or `name` prefixes followed by `:`, `=`, or a spaced hyphen, en dash, or em dash.
- It searches lines in order for a hyphenated match of 2 to 4 ASCII alphanumeric words. On the first matching line, it selects the match with the most hyphens. If matches tie, it selects the later match.
- If no line has a hyphenated match, it picks the first line with at least 2 ASCII alphanumeric words.
- It caps each word at 20 characters, caps the label at 4 words, and caps the final label at 48 characters.
- It returns `undefined` when fewer than 2 words remain.

The `buildTranscript` function builds the prompt transcript from `context.sessionManager.buildSessionProjection().messages` through `convertToLlm` with these limits:

- It keeps user text, assistant text, and assistant tool calls.
- It omits system messages, tool results, and thinking blocks.
- It clips user text to 1,500 characters, assistant text to 1,000 characters, and tool call arguments to 160 characters. Each clipped item ends with ` [...]` without splitting a UTF-16 surrogate pair.
- It JSON-serializes tool call arguments. It treats `undefined` and `null` as `{}`. Non-string results and serialization errors become an empty string.
- It keeps the last 12,000 characters of the combined transcript without splitting a UTF-16 surrogate pair. When it cuts earlier text, it prepends `[Earlier conversation truncated]\n\n`.

## Behavior

The extension registers handlers for `session_start`, `session_shutdown`, and `turn_end`.
These rules govern execution, timeouts, and errors:

- `turn_end` triggers a request only when `event.outcome` is `"completed"` and `event.turnIndex` is either `0` or a positive safe integer multiple of `interval`.
- The extension skips a turn when `pi.getSessionName()` returns a non-empty string. That check skips user-named sessions and subagent sessions. The extension checks the session name again before it applies a title.
- At most one request runs at a time. The extension skips due turns that arrive during an active request and does not queue them.
- Model requests time out after 45 seconds and abort their `AbortController` signal. `PI_TASK_LABEL_COMMAND` and `rex` executions each time out after 10 seconds.
- `session_start` and `session_shutdown` abort any active request and clear the remembered label.
- Invalid `PI_TASK_LABEL_COMMAND` templates log `[task-label] title generation failed:` and skip the turn before the extension builds the transcript or calls the model.
- Empty transcripts skip the auth check and model call.
- A missing `context.model` or a `false` result from `context.modelRegistry.hasConfiguredAuth` skips the model call.
- The extension still applies valid duplicate labels on later due turns.
- Invalid labels, responses with `stopReason` `"aborted"` or `"error"`, and late results after an abort leave the current title and remembered label unchanged.
- When `buildTranscript` throws, the extension logs `[task-label] transcript build failed:` with `console.error` and skips the model call.
- When generation or title updates fail without an abort, the extension logs `[task-label] title generation failed:` with `console.error`. It leaves the remembered label unchanged and clears the active request slot so a later due turn can retry.

## Development

Install dependencies and run all checks.

```sh
npm install
npm run check
```

`npm run check` runs four commands in sequence:

1. `npm run typecheck` runs `tsc --noEmit`.
2. `npm run lint` runs `eslint . --max-warnings=0`.
3. `npm run format:check` checks Prettier formatting on `src`, `test`, `package.json`, `tsconfig.json`, `eslint.config.js`, `README.md`, and `CHANGELOG.md`.
4. `npm run test` runs `vitest run`.

`npm run format` formats those files with Prettier.
`npm run test:watch` runs Vitest in watch mode.
`prepack` also runs `npm run check`.

## License

`pi-task-label` uses the [MIT License](LICENSE).
Copyright 2026 Kasim Kaizer.

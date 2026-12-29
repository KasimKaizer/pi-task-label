# pi-task-label

Pi extension that generates a short task label out of band and updates the terminal title.
The extension calls `context.modelRegistry.streamSimple` with a fresh session ID and no continuation.
The main session gets no extra turns.

## Install

Install the package for all Pi sessions:

```sh
pi install npm:pi-task-label
```

Try the package for one Pi session without installing it:

```sh
pi -e npm:pi-task-label
```

Remove the package:

```sh
pi remove npm:pi-task-label
```

## Environment

| Variable                 | Default | Effect                                                                             |
| ------------------------ | ------- | ---------------------------------------------------------------------------------- |
| `PI_TASK_LABEL_PREFIX`   | `""`    | Literal text placed before each generated label.                                   |
| `PI_TASK_LABEL_INTERVAL` | `10`    | Turn interval after turn 0. Valid values are trimmed integers from `1` to `10000`. |
| `PI_TASK_LABEL_COMMAND`  | Unset   | Command template used as the title target.                                         |
| `REX_BLOCK`              | Unset   | Selects `rex window rename -- <title>`.                                            |
| `REX_BIN_DIR`            | Unset   | Directory containing the `rex` binary.                                             |

## Configuration file

The default path is `<agent-dir>/extensions/pi-task-label.json`.
The agent directory comes from `PI_CODING_AGENT_DIR` or `~/.pi/agent`.

```json
{ "prefix": "", "interval": 10 }
```

Precedence, highest to lowest:

1. `registerTaskLabel` options
2. Environment variables
3. Config file
4. Defaults

The extension omits default values when saving.
When the config file is malformed, the extension uses defaults and logs `[task-label] config parse failed:`.

## Command

`/task-label` opens the Task label settings panel in TUI mode.
Use the panel to edit the prefix and interval.
The panel saves values to the config file unless `persistSettings` is `false`.
When an environment variable overrides a setting, the panel header lists the override.

## Title target

The extension selects one target in this order:

1. `PI_TASK_LABEL_COMMAND`
2. `REX_BLOCK`
3. `context.ui.setTitle`
4. None, which skips the turn before the model call

`pi.exec` targets use a 10-second timeout.

## Custom command parsing

The extension runs the command directly, not through a shell.
The extension splits tokens on whitespace.
Single quotes keep characters literal.
Double quotes use backslash escapes for `"`, `\`, `$`, backtick, and newline.
Empty token lists, unterminated quotes, and empty command tokens fail with `invalid PI_TASK_LABEL_COMMAND`.
The extension replaces `{title}` in arguments only.
If no argument contains `{title}`, the extension appends the title as the last argument.

## Title format

Generated labels contain 2 to 4 lowercase ASCII words joined by hyphens, such as `fix-login-redirect`.
The extension applies `prefix + label`.
The extension sends only the unprefixed label in later prompts.

`normalizeTitle` strips Markdown fences, quotes, emphasis, and leading `title`, `label`, `task`, or `name` prefixes.
The function keeps the match with the most hyphens on the first matching line.
Each word is capped at 20 characters, the label at 4 words, and the final label at 48 characters.

## Behavior

- The extension requests a label on turn 0 and every `interval` turns.
- The extension skips named sessions and subagent sessions.
- At most one request runs at a time.
- Model requests time out after 45 seconds.
- `session_start` and `session_shutdown` abort active work and clear the remembered label.
- Empty transcripts skip the model call.
- For an invalid command template, the extension logs `[task-label] title generation failed:` and skips the turn.
- Failed or invalid results leave the current title unchanged.

## Development

```sh
npm install
npm run check
```

`npm run check` runs typecheck, lint, format check, and tests.

## License

MIT License. Copyright 2026 Kasim Kaizer.

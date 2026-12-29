# pi-task-label

Pi extension that generates a short task label outside the current agent's context window and updates the terminal title.
The extension calls `context.modelRegistry.streamSimple` with a fresh session ID and no continuation, so it does not add messages or turns to the main session.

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

## Command

`/task-label` opens the Task label settings panel in TUI mode.
Use the panel to edit the prefix and interval.
The panel saves values to the config file.
When a valid environment variable overrides a setting, the panel header lists the override.

## Configuration file

The default path is `<agent-dir>/extensions/pi-task-label.json`.
The agent directory comes from `PI_CODING_AGENT_DIR` or `~/.pi/agent`.

```json
{ "prefix": "", "interval": 10 }
```

Precedence, highest to lowest:

1. Environment variables
2. Config file
3. Defaults

The extension omits default values when saving.
When the config file is malformed, the extension uses defaults and logs `[task-label] config parse failed:`.

## Environment variables

| Variable                 | Default | Effect                                                                                                                           |
| ------------------------ | ------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `PI_TASK_LABEL_PREFIX`   | `""`    | Literal text placed before each generated label.                                                                                 |
| `PI_TASK_LABEL_INTERVAL` | `10`    | Completed prompt runs between updates after the first update. Valid values are trimmed integers from `1` to `10000`.             |
| `PI_TASK_LABEL_COMMAND`  | Unset   | Command that sets the terminal title, such as `tmux rename-window -- {title}`. Overrides all targets. Empty values fall through. |
| `REX_BLOCK`              | Unset   | Falls back to `rex window rename -- <title>` after tmux, Zellij, and Screen, before WezTerm.                                     |
| `REX_BIN_DIR`            | Unset   | Directory containing the `rex` binary. Defaults to `rex` on `PATH`.                                                              |

## Title targets

The extension selects one target in this order:

1. `PI_TASK_LABEL_COMMAND`
2. `TMUX` runs `tmux rename-window [-t $TMUX_PANE] -- <title>`
3. `ZELLIJ` or `ZELLIJ_SESSION_NAME` runs `zellij action rename-tab -- <title>`
4. `STY` runs `screen [-p $WINDOW] -X title <title>`
5. `REX_BLOCK` runs `rex window rename -- <title>`
6. `WEZTERM_PANE` runs `wezterm cli set-tab-title --pane-id $WEZTERM_PANE -- <title>`
7. `context.ui.setTitle`
8. None, which skips the turn before the model call

The Rex target uses `REX_BIN_DIR` when set.
`pi.exec` targets use a 10-second timeout.

## Title format

Generated labels contain 2 to 4 lowercase ASCII words joined by hyphens, such as `fix-login-redirect`.
The extension applies `prefix + label`.
The extension sends only the unprefixed label in later prompts.

`normalizeTitle` strips Markdown fences, quotes, emphasis, and leading `title`, `label`, `task`, or `name` prefixes.
The function keeps the match with the most hyphens on the first matching line, preferring the last match on a tie.
If no line has a hyphenated match, it uses the first line with at least two ASCII alphanumeric words.
Each word is capped at 20 characters, the label at 4 words, and the final label at 48 characters.

## Custom command parsing

The extension runs the command directly, not through a shell.
The extension splits tokens on whitespace.
Single quotes keep characters literal.
Double quotes use backslash escapes for `"`, `\`, `$`, backtick, and newline.
`buildTitleCommand` rejects empty templates, unterminated quotes, dangling backslashes, and empty command tokens with `invalid PI_TASK_LABEL_COMMAND`.
A blank `PI_TASK_LABEL_COMMAND` value is treated as unset and falls through to the next target.
The extension replaces `{title}` in arguments only.
If no argument contains `{title}`, the extension appends the title as the last argument.

## Behavior

- The extension requests a label after the first completed turn and every `interval` completed turns, and skips named or subagent sessions.
- A completed turn is one finished prompt run, including all tool calls, retries, and queued work. It is not one model request.
- At most one request runs at a time. Each label update has a 45-second deadline.
- `session_start` and `session_shutdown` abort active work and clear the remembered label.
- Empty transcripts skip the model call. Invalid command templates, failed title updates, and thrown request errors leave the current title unchanged and log `[task-label] title generation failed:`.
- Aborted, timed-out, or errored model responses leave the current title unchanged and skip the log.

## Development

```sh
npm install
npm run check
```

`npm run check` runs typecheck, lint, format check, and tests.

## License

MIT License.

# pi-task-label

A [Pi](https://pi.dev) extension that names the current task and keeps the terminal title in sync. It asks a model for a short label out of band, so the request never enters the main session or adds turns to the agent loop.

The label is 2–4 lowercase words joined by hyphens, for example `fix-login-redirect`.

## Install

```sh
pi install npm:pi-task-label
```

Remove it with:

```sh
pi remove npm:pi-task-label
```

## Behavior

- After the first completed turn and every 10 completed turns, the extension sends the conversation tail to the currently selected model.
- Requests use `cacheRetention: "none"`, `disableContinuation: true`, and a fresh session ID. The request is aborted after 45 seconds.
- Turns that were aborted or ended with an error are ignored. Only one title request runs at a time.
- Named sessions are skipped. This avoids rewriting subagent tabs and tabs a user has already named.
- The transcript is capped at 12,000 characters and keeps the tail. User turns are clipped to 1,500 characters, assistant text to 1,000 characters, and tool arguments to 160 characters. System messages, tool results, and thinking blocks are omitted.
- The response must contain at least two normalized words and is capped at 48 characters. Invalid responses are discarded without changing the title.
- Outside [Rex](https://github.com/KasimKaizer/rex), the title is set with Pi's `ctx.ui.setTitle()`. Inside a Rex pane (`REX_BLOCK` is set), the extension runs `rex window rename <label>` instead, using `$REX_BIN_DIR/rex` when `REX_BIN_DIR` is set.
- Failures are logged as `[task-label]` errors and cleared so a later turn can try again.

## Configuration

| Environment variable     | Default | Description                                                                                                         |
| ------------------------ | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `PI_TASK_LABEL_INTERVAL` | `10`    | Number of completed turns between updates. Accepts positive integers up to `10000`; other values fall back to `10`. |

`REX_BLOCK` and `REX_BIN_DIR` come from a Rex pane. Leave them unset to use the terminal title API.

## Development

```sh
npm install
npm run check
```

`npm run check` runs TypeScript, ESLint with type-aware rules, Prettier, and the Vitest property tests.

## License

MIT

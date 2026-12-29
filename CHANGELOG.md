# Changelog

## [0.1.0] - 2026-12-29

### Added

- Out-of-band task label generation after the first completed turn and every configured interval.
- Literal `PI_TASK_LABEL_PREFIX` support, always placed before the generated label.
- `PI_TASK_LABEL_COMMAND` support for any terminal multiplexer or provider.
- `/task-label` settings panel for prefix and update interval, persisted to `pi-task-label.json`.
- Rex window renaming when `REX_BLOCK` is set, with `ctx.ui.setTitle()` as the default target.
- Transcript clipping, label normalization, timeouts, overlap protection, and session cleanup.
- Property-based tests for normalization, transcript serialization, interval parsing, title targets, and extension behavior.

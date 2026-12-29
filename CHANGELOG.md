# Changelog

## [0.1.4] - 2026-12-30

### Fixed

- Title updates now run on `agent_settled` instead of `turn_end`, so the interval counts completed prompt runs instead of individual model requests and tool turns.
- Aborted runs are skipped without advancing the turn count.

## [0.1.3] - 2026-12-30

### Changed

- Clarified the package description and README with "outside the current agent's context window".

## [0.1.2] - 2026-12-30

### Changed

- Replaced "out of band" wording with "independently" in the package description, README, and changelog.

# Changelog

## [0.1.1] - 2026-12-30

### Added

- Auto-detected tmux, Zellij, WezTerm, and GNU Screen title targets, including WezTerm `--pane-id`.
- Trimmed tmux, WezTerm, Screen, and Rex environment values.

### Fixed

- Surrogate pair splitting in clipped labels and truncated transcripts.
- Aborted and truncated title commands report distinct failure details.
- The settings panel warns only for valid interval environment overrides.
- README target priority, command parsing, and behavior match the implementation.

### Changed

- The Rex fallback now runs after tmux, Zellij, and Screen, before WezTerm.

## [0.1.0] - 2026-12-29

### Added

- Independent task label generation after the first completed turn and every configured interval.
- Literal `PI_TASK_LABEL_PREFIX` support, always placed before the generated label.
- `PI_TASK_LABEL_COMMAND` support for any terminal multiplexer or provider.
- `/task-label` settings panel for prefix and update interval, persisted to `pi-task-label.json`.
- Rex window renaming when `REX_BLOCK` is set, with `ctx.ui.setTitle()` as the default target.
- Transcript clipping, label normalization, timeouts, overlap protection, and session cleanup.
- Property-based tests for normalization, transcript serialization, interval parsing, title targets, and extension behavior.

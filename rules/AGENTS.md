# Post-Compact Memory

- When a context compaction (`CHECKPOINT`) occurs, the `post-compact-memory` plugin's `PreInvocation` hook automatically injects the last 2 pure-dialogue turns (plus any in-progress user request) as a `[Post-Compaction Pure Dialogue Recovery]` system message.
- If earlier pre-compaction context is needed, search `<artifactDir>/dialogue_backup.md` (or `docs/dialogue_backup_<conv_id[:8]>.md` when the workspace has a `docs/` directory).

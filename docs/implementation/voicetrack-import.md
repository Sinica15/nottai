# Importing from VoiceTrack (Android) via adb

VoiceTrack keeps its data in a private SQLite DB (`/data/data/com.voicetrack/databases/voicetrack.db`, `allowBackup=false`),
so a plain `adb pull` cannot read it. What worked (2026-12-06), non-destructively:

1. Save the installed APK: `adb shell pm path com.voicetrack` → `adb pull …/base.apk`.
2. Confirm the signer matches your local debug build (`apksigner verify --print-certs`, same debug keystore).
3. `adb install -r -d <voic_track>/build/VoiceTrack-debug.apk` — same signature ⇒ **data is kept**, the app becomes debuggable.
4. `adb exec-out run-as com.voicetrack cat databases/voicetrack.db > voicetrack.db` (also `files/media/*.m4a` if wanted).
5. Reinstall the saved original APK the same way (data still kept; verified the plans were still there).
6. `pnpm import:voicetrack voicetrack.db [--dry-run]` — idempotent (`voicetrack:capture:<id>` / `voicetrack:item:<id>`).

Mapping: captures → inbox items (transcript, original date, provenance); notes/ideas → notes/ideas; plans → tasks
(due date, done state, tags; plans without a date go to the backlog). Originals stay in the inbox as `processed`.
Skipped: 2 captures with empty transcripts (recordings of 1–2 s); their audio was **not** exported.
Not imported: Mistral API key and other settings (deliberately).

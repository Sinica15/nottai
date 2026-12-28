# ADR 0006: Capture and import are idempotent by `externalId`
Telegram export, Telegram bot and the phone's offline queue all send `externalId` (`telegram:<chat>:<msg>`, `mobile:<id>`); the server returns `duplicate` instead of creating a second item. Attachments are content-addressed (sha256). Processing jobs are unique per (type, attachment, entity).

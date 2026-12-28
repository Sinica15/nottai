# Domain model

Implemented tables: `conversations`, `messages`, `tool_calls`, `runs`, `agent_sessions`, `runners`, `inbox_items`, `notes` (+`note_revisions`; `kind` = note|idea|reference), `workspaces`, `tasks`, `calendar_events`, `decisions`, `artifacts`, `attachments`, `relations`, `tags`, `canvases`/`canvas_nodes`/`canvas_edges`, `processing_jobs`, `approvals`, `audit_log`, plus the FTS5 table `search_idx`
(`apps/server/src/schema.ts`, migrations in `apps/server/drizzle`).

Planned graph (typed entities + a separate `relations` table, no EAV): InboxItem, Note, Idea, Reference, Attachment,
Workspace, Project, Task, CalendarEvent, Canvas/CanvasNode/CanvasEdge, Artifact, Decision, Relation, ProcessingJob,
ExecutionTarget. Every entity gets id, created/updated, source, status, tags, provenance. Originals are immutable;
transformations create new objects linked by `Relation` rows.

```mermaid
flowchart TD
    Raw[Raw input] --> Inbox --> Note & Reference & Idea & Task & Archive
    Note <--> Idea
    Idea --> Conversation --> Canvas & Artifact & Decision & Task
    Idea --> Workspace --> Project --> Task --> Calendar
    Workspace --> Directory --> Code --> Artifact
```

Decision taken: SQLite is the canonical store for notes (one source of truth). Markdown import/export is NOT implemented yet (materialize writes selected notes into `docs/context.md`).

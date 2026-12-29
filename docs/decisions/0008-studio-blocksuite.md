# 0008 — Project boards: a BlockSuite view of a workspace that the user and the agent edit together

Status: accepted. Date: 2026-12-28.

## Decision
*Changed 2026-12-29:* the board is a pinboard of sticky notes, not a diagram. The agent is told not to connect or group notes unless asked (the operations still exist). BlockSuite's own toolbar, zoom bar and connection arrows are hidden; the app has its own small toolbar, and text selected in a chat answer can be dragged onto the board.
0. **Where it lives:** not a section of its own. A workspace has two views, «Обзор» (description, notes, tasks) and «Доска»; one board per project (`studio_docs.workspace_id`, kept by the client). The server, contracts and MCP tools keep the `studio` name. A chat message is about a board only while that board is on screen.
1. **Editor:** `@blocksuite/affine` 0.22.4 (MIT) in the desktop app, loaded lazily (about 1.8 MB gzip). Page and Edgeless views of one document. Only `apps/desktop/src/studio/blocksuite.ts` imports it; a local `.d.ts` shim keeps its sources out of our strict type check.
2. **One source of truth:** a Yjs document per board on the server (`studio_docs.state`, BlockSuite's own block schema). Editors are replicas: they load the state and exchange increments (`POST /api/studio/:id/updates`, WS `studio.update`). No editor has to be mounted for an agent to edit. The server writes the format with plain `yjs`: running BlockSuite headless under tsx fails (its DI depends on class-field semantics).
3. **Operations, not Yjs:** agents send typed, zod-validated operations (`packages/contracts/src/studio.ts`). The server resolves temporary refs, records inverses per batch (undo keeps what the user changed afterwards), holds deletions and "suggest" batches as proposals, and lays out only new elements with ELK; existing positions move only on an explicit `layout` operation (or the first fill of an empty board).
4. **How agents reach it**
   - *Claudexor chats:* its public thread/turn API cannot attach custom MCP servers (`extra_mcp_servers` is internal to the engine's delegation belt). So the turn prompt carries a compact board description and the agent answers with a fenced ```` ```canvas ```` block, one JSON operation per line, which the server validates and applies as text arrives. The engine delivers whole paragraphs, so changes can land all at once.
   - *MCP clients:* `canvas_list_documents`, `canvas_get_active_document`, `canvas_get_document`, `canvas_search`, `canvas_create_document`, `canvas_apply_operations` over the same REST routes. The MCP token cannot delete without confirmation or accept proposals.
5. **Context:** the agent gets ids, kinds, short texts and links, never coordinates or binary state, narrowed by scope (selection, neighbors, group, board, board+project). Knowledge is pulled through a `search` operation that runs one follow-up turn. Sensitive and secret-looking items are withheld.
6. **Reference cards** store entity type and id in the board's `pos:meta` map; deleting a card never deletes the entity.

Markdown notes are unchanged.

## Limits
- Undo does not delete tasks an agent created in the organizer.
- Mobile: the REST contracts are platform independent; there is no board view in Expo yet (a read-only WebView of the web build is the likely route, not tried).
- No board import/export, no search inside boards, proposals are shown as a list rather than drawn on the canvas.

# Connection Groups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add account-persistent, single-level connection groups to the master sidebar without changing connection identity, credentials, active queries or MCP grants.

**Architecture:** Keep organization separate from encrypted ConnectionSettings in additive owner-scoped tables in the existing private SQLite store. ConnectionRegistry exposes organization operations without replacing Entry/service/settings, authenticated Java routes return safe snapshots, and the existing sidebar consumes them. Browser storage contains only account-scoped expansion preferences, never authoritative memberships.

**Tech Stack:** Existing Java17/JDBC/SQLite, Gson StrictJson, vanilla JS/CSS/HTML, Node test runner and synthetic Java fixture programs. No new dependencies.

**Spec:** docs/superpowers/specs/2026-11-30-connection-groups-design.md (user approved server persistence and single-level behavior).

## Global Constraints

- Work on master in the existing checkout; do not merge standalone-client changes, create another worktree, commit/push, release or restart services without a separate request.
- One level of named groups, at most50/account, trimmed1–80character names, case-insensitive uniqueness within an account; no implicit Dev/Prod policy.
- Each owned saved connection belongs to at most one group. Deleting a group moves members to Ungrouped; deleting a connection removes its membership atomically.
- Owner comes only from authenticated server actor, never request payload. Reject foreign/missing groups/connections without leaking their existence.
- Organizing connections never changes credentials/profile generation, connected/default state, active console target, or MCP grants. No database connections or SQL queries on group operations.
- Keep source style and DB/History/Logs rail; accessible dialogs/buttons, safe text rendering, useful failure feedback. Refresh server snapshot after successful writes, do not claim success after failures.
- Synthetic disposable database/HTTP fixtures only. No production writes, live services, .env/credential file reads, new host security policies or relaxed product deadlines.
- Existing runner restrictions may block full acceptance; retain exact command/log/status, do not equate partial/focused checks with full npm test.

## Review Focus

1. An open SQL console or MCP grant must not be redirected/invalidated by a group move; pin unchanged Entry/service/settings/generation and tab IDs.
2. Two concurrent owner sessions creating case-variant duplicate names or deleting groups/connections must not leave ambiguous groups or dangling memberships; enforce transactional database constraints and test competing instances.
3. A stale move dialog selecting a deleted destination must receive a controlled error, retain authoritative state and permit recovery; test server rejection and client stale-response handling.
4. A malicious group label, another account's cached expansion map, or corrupt local browser storage must not inject HTML or reveal names across accounts; test literal text and key namespacing.
5. Collapsed/empty groups and object searches must remain discoverable and keyboard operable without fetching unrelated metadata or changing connection targeting; test filtering and aria/focus behavior.

---

### Task1: Durable owner-scoped organization and safe registry operations

**Files:**
- Create java-service/src/com/peentar/thriftquery/ConnectionGroup.java for validated group ID/name normalization and safe JSON representation.
- Modify java-service/src/com/peentar/thriftquery/ConnectionStore.java for additive tables and transactional CRUD/membership operations and connection deletion cleanup.
- Modify java-service/src/com/peentar/thriftquery/ConnectionRegistry.java for organization operations serialized with existing save/delete and validated snapshots.
- Create java-service/src/com/peentar/thriftquery/ConnectionGroupStoreTest.java and ConnectionGroupRegistryTest.java.
- Modify test-java.sh to actually execute both programs.

**Interfaces:**
- ConnectionGroup record(String id,String name) normalizes/validates names; unique key uses Locale.ROOT, rejects blank/control characters and over80characters; IDs generated server-side UUIDs.
- ConnectionStore.GroupSnapshot record(List<ConnectionGroup> groups,Map<String,String> memberships), map is connectionId→groupId, no entry means Ungrouped.
- ConnectionStore groups(), createGroup(String name), renameGroup(String id,String name), deleteGroup(String id), assignGroup(String connectionId,String nullableGroupId). Missing/foreign IDs use a controlled not-found exception; duplicate/invalid/capacity are controlled validation errors.
- Registry delegates these operations without replacing Entry/settings/service or touching generation/default state. Expose organization snapshot independently of details/credentials.
- Create owner-scoped group and membership tables with database uniqueness for owner+normalized-name and one membership per owned connection. Validate ownership and target existence inside the same transaction as the write. Read snapshots join to owned connections/groups, never emit stale references. Keep private-file/key/open discipline intact; no replacement key or database on failures.

- [ ] Write failing persistence/isolation tests: empty old schema; legacy connections Ungrouped; quoted/non-ASCII labels; create/rename/reopen/delete;50group limit; duplicate case variants; blank/control/over80labels; foreign/missing IDs; ungroup; owner-scoped duplicate names; membership cleanup on connection deletion.
- [ ] Execute focused new test programs and retain RED (substantive assertions after compilation where possible; do not count missing imports alone).
- [ ] Implement minimal additive store/record/registry logic. Existing credential schema and encrypted rows remain untouched by group operations. Serialize multi-instance changes transactionally, rollback partial writes, preserve runtime state if persistence fails.
- [ ] Add registry tests for active Entry/service/default/generation equality after create/move/rename/delete, in-memory synthetic registry behavior if needed, and competing store instances for uniqueness and deletion cleanup.
- [ ] Execute focused tests GREEN, existing connection store/ownership/MCP-profile regressions; retain raw outputs and classpath/commands.

### Task2: Authenticated organization API and activity integration

**Files:**
- Modify java-service/src/com/peentar/thriftquery/ThriftQueryServer.java, ActivityAudit.java and AuditStore.java.
- Create java-service/src/com/peentar/thriftquery/ConnectionGroupHttpTest.java.
- Modify test-java.sh, openapi.yaml, public/index.html (activity action options) and public/activity.js only if its action labels require additions.

**Interfaces:**
- GET /api/connection-groups → {groups:[{id,name}],memberships:[{connectionId,groupId}]} for authenticated owner only.
- POST /api/connection-groups body{name} →200{ok:true,group:{id,name}}.
- PATCH /api/connection-groups/{id} body{name} →200{ok:true,group:{id,name}}.
- DELETE /api/connection-groups/{id} →200{ok:true}; removes only that group's memberships.
- PUT /api/connection-group-memberships body{connectionId,groupId:null|string} →200{ok:true}; null removes membership. Strict type/field/body validation, no credentials/owner fields.
- All endpoints use existing authenticated route/account-header/CSRF handling and owner registry. Method mismatch405, malformed400, missing/foreign404, storage/audit failure503. No arbitrary path prefix dispatch or reserved ID collisions.
- Audit actions group.list/create/rename/delete and connection.group; membership audit includes connectionId, no names/credentials/raw request body. Extend allowlisted actions and UI filter labels; MCP cannot forge new server-only actions.

- [ ] Write failing real-loopback synthetic HTTP tests for CRUD/restart snapshot, logged-out/cross-account/stale-header denial, foreign group/connection IDs, group membership deletion, duplicate/invalid JSON/types/unknown fields/method/path errors.
- [ ] Assert organization routes cause zero synthetic JDBC submissions and leave connected state/profile generation intact. Assert exact audit attribution/no sensitive fields and fail-closed audit-unavailable behavior.
- [ ] Run RED; implement minimal routes with existing wrappers/StrictJson and Task1 registry API; document request/response/errors in OpenAPI.
- [ ] Run GREEN plus existing HTTP/ownership/MCP/audit regressions. No live databases or production server mutations.

### Task3: Sidebar folder workflows and regression verification

**Files:**
- Modify public/app.js, public/index.html and public/styles.css.
- Modify test/workbench-controller.test.js with group API fixture state and real controller interaction tests, test/session.test.js if shared dialog/account tests need coverage.
- Modify README.md to explain account-server group persistence and organization-only semantics.

**Interfaces:**
- state.connectionGroups: Array<{id,name}>; state.connectionGroupMemberships: Map<connectionId,groupId>; state.groupExpansion is account-scoped browser preference only.
- loadConnectionGroups() fetches authoritative snapshot with stale-response guards; create/rename/delete/move functions perform the Task2 request then refresh snapshot, render sidebar, and show accurate success/failure. On account switch existing session conceal/reload remains authoritative.
- New group button; create/rename name dialog; delete confirmation dialog explicitly states connections remain; move dialog with group select and Ungrouped. Disable duplicate submissions, cancel does no write, preserve dialog state on failure. Group changes do not reuse connection Save/Connect or credential detail APIs.
- Render alphabetical group sections with counts and empty-state text, Ungrouped last; folder disclosure aria-expanded/focus keys; literal labels via textContent. Each connection has Move to group. Preserve connection metadata renderer and per-console IDs.
- Search group/source names and existing loaded object contents; matching groups reveal all contained connections, matching entries appear despite collapsed preference; exiting search restores preference. No metadata fetch solely from group toggles/moves.

- [ ] Extend synthetic API fixture first and add failing controller tests for empty/occupied folders, create/rename/delete+cancel, move/ungroup, failed/stale writes, account-isolated expansion, literal malicious labels, search-through-collapse and keyboard/focus handling.
- [ ] Add invariant tests that live tab connectionId, in-flight query body/association, result/history and metadata state remain unchanged by organization changes, and no password/details/connect/save requests occur.
- [ ] Execute RED, implement the UI using existing dark compact styles/dialog patterns, then execute GREEN and all controller/session/activity/frontend tests.
- [ ] Run final npm test, npm run check and git diff --check once after final product edit, retaining actual logs/exits/counts; if environment blocks, stop that gate and report precise missing execution, not historical totals. Independently review exact task delta for correctness/security/spec coverage before calling implementation complete.
- [ ] Manual browser rendering smoke where a sandbox-capable browser is available; explicitly distinguish DOM-controller tests from rendered-browser acceptance. No disabling browser sandbox.

## Execution and publication

Suggested execution: Native implementation in this session with one independent reviewer at the end; tasks share registry/store/API/controller interfaces closely. Existing checkout remains on master as requested. Implementation can be delegated one task at a time if the user prefers independent task gates. Do not commit/push or deploy under the previous standalone-checkpoint authorization; it applied to a different branch and task.

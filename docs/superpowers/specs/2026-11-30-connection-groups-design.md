# Sidebar connection groups

Status: approved by user: "Per akun di server" and "Setuju, lanjut implementasi" for the single-level proposal. Builder defaults below are implementation choices, not separately requested user policies.

## Intent and agreed scope

Work from master, not feature/standalone-clients. Let users organize database connections into named folders/groups such as Dev and Prod. The user chose persistence per authenticated account on the server, consistent across browsers/devices. Existing server connection ownership, authentication, audit, console targeting and MCP grants remain intact.

## Approaches

- Account-scoped server groups (user selected): durable across browsers/devices and consistent with server-owned connection profiles; requires storage/API and UI changes.
- Browser-only groups (not selected): smaller implementation but local to one browser and not synchronized with the account.

Builder recommendation: one level of named groups, no nested hierarchy or drag-and-drop initially. Store organization separately from credential settings so moving a connection cannot reconnect/disconnect it, change its generation or invalidate MCP grants.

## Proposed behavior

- Add a New group action beside existing sidebar connection controls. Create and rename via accessible dialogs with validation/error feedback.
- Each group has a folder icon, name, connection count and expand/collapse control; empty groups remain visible. Rename and Delete are available on the group row.
- Existing and newly created connections start under Ungrouped. Use a Move to group action on a connection to select a destination, including Ungrouped, without re-entering credentials.
- Each connection belongs to at most one group. Connection selection, metadata, SQL consoles and in-flight queries continue to use the same connection ID.
- Delete group requires confirmation and moves its connections to Ungrouped; it never deletes or disconnects connections. Deleting a connection clears its membership.
- Filter supports group/connection names while preserving loaded-object filtering and exposing matching entries even if their group was collapsed.
- Preserve the existing compact dark sidebar and DB / History / Logs navigation. Group labels are rendered as text, never HTML.
- Organization is not an access control, read-only setting or production-query protection. Dev and Prod are user-provided names, not hardcoded groups or implicit policies.

Example:

    Data sources                  New group
      Dev (2)
        app-dev
        reporting-dev
      Prod (1)
        app-prod
      Ungrouped (1)
        sandbox

## Storage and API constraints

Use additive account-scoped SQLite organization storage with stable group IDs and validated memberships referencing the caller's saved connection IDs. Never accept owner identity from request bodies. Preserve the existing encrypted credential rows/key lifecycle and avoid altering profile generation for organization-only updates. Changes must be atomic, including delete-group membership cleanup, and survive server restart. Cross-account IDs must not expose or mutate another account's group or connection. Unknown/deleted IDs and invalid names must return controlled errors, not silently move connections.

Builder defaults: trimmed group names up to 80 characters, unique case-insensitively within an account; at most 50 groups/account; alphabetical group ordering with Ungrouped last. Validate IDs, bounded request bodies and methods consistently with existing APIs. Use existing authenticated request/account-header and activity-audit mechanisms; do not log credentials or profile details for group actions. Browser expansion state may be account-scoped locally; authoritative groups/memberships live on the server. Server state is refreshed after organization changes, with no optimistic success on failed writes.

## Verification and limits

Write failing tests before implementation: group CRUD/membership persistence, legacy connections remain ungrouped, owner isolation, rejected foreign/missing IDs, validation/capacity, safe deletion and concurrent/atomic cleanup. Cover sidebar dialogs, moves, filtering, empty/collapsed groups, account isolation, failure feedback and unchanged console/MCP/profile behavior. Run relevant focused tests, npm test, npm run check and git diff --check. Use synthetic disposable stores/servers only, never production databases, live services or credential files. Report any environment blocker honestly; do not weaken sandbox/deadlines.

This task does not resume or merge standalone desktop work, add installers, change server deployment, commit/push, create releases or restart services without a separate request.

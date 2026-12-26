// `GET /api/v1/assistant/operations` como o engine responde a quem administra
// (`crates/ai-memory-web/src/routes/assistant_operations.rs`, `CATALOG`), na
// ordem dele, e uma proposta de cada operação de projeto.

export const CATALOG = {
  operations: [
    {"id": "lint", "group": "maintenance", "description": "check a project's pages for problems", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project_name", "required": false, "max_chars": null}, {"name": "no_llm", "type": "boolean", "required": false, "max_chars": null}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/lint", "request": [{"name": "workspace", "in": "body", "argument": "workspace"}, {"name": "project", "in": "body", "argument": "project"}, {"name": "dry_run", "in": "body", "value": false}, {"name": "no_llm", "in": "body", "argument": "no_llm"}], "preview": {"dry_run": true}, "undo": "checkpoint", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "reorg", "group": "maintenance", "description": "move sessions to the project of the folder they ran in", "arguments": [], "scope": "server", "permission": "admin", "method": "POST", "path": "/admin/reorg", "request": [{"name": "dry_run", "in": "body", "value": false}], "preview": {"dry_run": true}, "undo": "none", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "compact", "group": "maintenance", "description": "rebuild the search indexes and shrink the database file", "arguments": [], "scope": "server", "permission": "admin", "method": "POST", "path": "/admin/compact", "request": [{"name": "confirm", "in": "body", "value": true}, {"name": "background", "in": "body", "value": true}], "preview": null, "undo": "not_needed", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "embed", "group": "maintenance", "description": "compute the vectors that search by meaning uses", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project_name", "required": false, "max_chars": null}, {"name": "reembed", "type": "boolean", "required": false, "max_chars": null}, {"name": "all_projects", "type": "boolean", "required": false, "max_chars": null}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/embed", "request": [{"name": "workspace", "in": "body", "argument": "workspace"}, {"name": "project", "in": "body", "argument": "project"}, {"name": "reembed", "in": "body", "argument": "reembed"}, {"name": "dry_run", "in": "body", "value": false}, {"name": "all_projects", "in": "body", "argument": "all_projects"}], "preview": {"dry_run": true}, "undo": "not_needed", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "forget_sweep", "group": "maintenance", "description": "remove expired and faded memory of a project", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project_name", "required": false, "max_chars": null}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/forget-sweep", "request": [{"name": "workspace", "in": "body", "argument": "workspace"}, {"name": "project", "in": "body", "argument": "project"}, {"name": "dry_run", "in": "body", "value": false}], "preview": {"dry_run": true}, "undo": "none", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "commit", "group": "maintenance", "description": "save a checkpoint of the wiki", "arguments": [{"name": "message", "type": "text", "required": true, "max_chars": 200}], "scope": "server", "permission": "admin", "method": "POST", "path": "/admin/commit", "request": [{"name": "message", "in": "body", "argument": "message"}], "preview": null, "undo": "not_needed", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "approve_pending", "group": "proposal", "description": "apply a pending write to its page", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project_name", "required": false, "max_chars": null}, {"name": "id", "type": "pending_id", "required": true, "max_chars": null}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/pending-writes/{id}/approve", "request": [{"name": "workspace", "in": "query", "argument": "workspace"}, {"name": "project", "in": "query", "argument": "project"}, {"name": "id", "in": "path", "argument": "id"}], "preview": null, "undo": "checkpoint", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "reject_pending", "group": "proposal", "description": "discard a pending write", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project_name", "required": false, "max_chars": null}, {"name": "id", "type": "pending_id", "required": true, "max_chars": null}, {"name": "reason", "type": "text", "required": false, "max_chars": 500}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/pending-writes/{id}/reject", "request": [{"name": "workspace", "in": "query", "argument": "workspace"}, {"name": "project", "in": "query", "argument": "project"}, {"name": "id", "in": "path", "argument": "id"}, {"name": "reason", "in": "body", "argument": "reason"}], "preview": null, "undo": "none", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "merge_project", "group": "project", "description": "join two projects of one workspace, even of one name: `from` goes away and all it has moves into `into`; any order when the person did not say which stays", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "from", "type": "project", "required": true, "max_chars": 300}, {"name": "into", "type": "project", "required": true, "max_chars": 300}], "scope": "two_projects", "permission": "admin", "method": "POST", "path": "/admin/merge-project", "request": [{"name": "workspace", "in": "body", "argument": "workspace"}, {"name": "from_project_id", "in": "body", "argument": "from"}, {"name": "into_project_id", "in": "body", "argument": "into"}, {"name": "confirm", "in": "body", "value": true}], "preview": {"confirm": false}, "undo": "none", "confirmation": "typed", "typed_field": "from", "secret": false},
    {"id": "rename_project", "group": "project", "description": "give a project another name", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project", "required": false, "max_chars": 300}, {"name": "to", "type": "new_name", "required": true, "max_chars": 100}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/rename-project", "request": [{"name": "workspace", "in": "body", "argument": "workspace"}, {"name": "project_id", "in": "body", "argument": "project"}, {"name": "to", "in": "body", "argument": "to"}], "preview": null, "undo": "inverse", "confirmation": "button", "typed_field": null, "secret": false},
    {"id": "move_project", "group": "project", "description": "take a project, whole, to another workspace; joining it to a project is merge_project", "arguments": [{"name": "workspace", "type": "workspace", "required": false, "max_chars": null}, {"name": "project", "type": "project", "required": false, "max_chars": 300}, {"name": "to_workspace", "type": "new_name", "required": true, "max_chars": 100}], "scope": "project", "permission": "admin", "method": "POST", "path": "/admin/move-project", "request": [{"name": "from_workspace", "in": "body", "argument": "workspace"}, {"name": "project_id", "in": "body", "argument": "project"}, {"name": "to_workspace", "in": "body", "argument": "to_workspace"}, {"name": "confirm", "in": "body", "value": true}], "preview": null, "undo": "inverse", "confirmation": "button", "typed_field": null, "secret": false},
  ],
};

export type CatalogEntry = Record<string, unknown> & { id: string };

/** Uma entrada do catálogo, com o que o teste muda nela. */
export function entry(id: string, changes: Record<string, unknown> = {}): CatalogEntry {
  const found = CATALOG.operations.find((operation) => operation.id === id);
  if (!found) throw new Error(`no operation ${id}`);
  return { ...found, ...changes };
}

const FROM_ID = "0199c1f0-0000-7000-8000-00000000000b";
const INTO_ID = "0199c1f0-0000-7000-8000-00000000000a";

export const mergeProposal = {
  action: "operation" as const,
  body: { confirm: true, from_project_id: FROM_ID, into_project_id: INTO_ID, workspace: "default" },
  id: "merge",
  operation: "merge_project",
  preview: true,
  summary: '"beta" goes away and everything it has moves into "alpha", which stays. Workspace: "default".',
  target: { from: "beta", from_project_id: FROM_ID, into: "alpha", into_project_id: INTO_ID, workspace: "default" },
};

export const mergeReport = {
  dry_run: true,
  from: "default/beta",
  from_project_id: FROM_ID,
  handoffs: 3,
  into: "default/alpha",
  into_project_id: INTO_ID,
  observations: 90,
  page_conflicts: 1,
  page_versions: 12,
  sessions: 7,
  workstreams: 0,
};

export const renameProposal = {
  action: "operation" as const,
  body: { project_id: FROM_ID, to: "gamma", workspace: "default" },
  id: "rename",
  operation: "rename_project",
  preview: false,
  summary: '"beta" gets the name "gamma". Workspace: "default".',
  target: { project: "beta", project_id: FROM_ID, to: "gamma", workspace: "default" },
};

export const moveProposal = {
  action: "operation" as const,
  body: { confirm: true, from_workspace: "default", project_id: FROM_ID, to_workspace: "archive" },
  id: "move",
  operation: "move_project",
  preview: false,
  summary: '"beta" moves from workspace "default" to workspace "archive", which is created if it does not exist.',
  target: { project: "beta", project_id: FROM_ID, to_workspace: "archive", workspace: "default" },
};

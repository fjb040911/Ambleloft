# Native task surfaces

The host consumes a small A2UI 1.0 profile. The three JSON Schema files in [schema](schema/) are copied from [a2ui-project/a2ui at 5a8b77a](https://github.com/a2ui-project/a2ui/tree/5a8b77ae4cca0934a0f88a2b73a54e68bbef679c/specification/v1_0/json/) with the upstream [license](schema/LICENSE). Validation uses Ajv 2020 and an in-process component schema. No remote catalog or runtime is downloaded.

A project-scoped read operation can return a JSON string in `a2ui` plus a short public `summary`. The task records the initial snapshot. The model receives the acknowledgement. Use `urn:ambleloft:shadcn:1` and send a createSurface, one updateComponents with a flat root Column, and updateDataModel messages for /draft and /view. The closed catalog in [protocol.cjs](protocol.cjs) supports numeric Fields, Text, Metrics, Table, LineChart, Button, SetValue, Refresh and Home. No HTML, remote assets, arbitrary functions or streaming component replacement.

The renderer emits a versioned action from a declared Button. It can only reach an operation exposed to pages on the same extension, bound to the same project. The host supplies the project and a conversation-scoped opaque task reference, checks grants and handles confirmation. The private read and home RPCs are host controls. The single Refresh must target a read operation. The service returns a JSON string in `a2uiPatch` containing data updates for that surface only. A changed /view/draftRevision allows a read to restore saved values while keeping unsent edits intact. Unsubmitted edits are local to the mounted form.

The embedded chart uses the current theme. MCP Apps with ui:// resources keep the sandbox renderer. Run `node --test tests/mcp-apps.test.cjs` to exercise both paths.

### Project binding and follow-up turns

For project-scoped operations that declare projectId, the agent-facing tool
schema omits that field. The operation router injects the active project before
validating the original schema and denies explicit mismatches. Page callers
continue to supply the selected project. Only redacted numeric inputs with
matching form fields are included in the confirmation preview.

An operation can declare a boolean replacePrevious output and return true to
retire its previous task surface. The history view resolves the newest surface
within that operation and task, even when the earlier turn came from a cached
page. Independent tools and conversations keep their own surfaces.

### Completion events

A confirmed, project-scoped extension write may declare and return a string
`taskWatch` encoding `{id,operation}`. The operation is a local handler name
on the same extension. It must be a project-scoped page read. The host calls
it with `{projectId,eventId}` and the original opaque task reference.

Return a string `taskResult` encoding `{id,state}`. Use pending to keep
waiting and closed to discard cancelled, failed, stale or opted-out work.
Completed results must include `title`, `instruction` and a bounded structured
`data` summary. Both the operation and its completion data must be appropriate
for the task's configured provider. Describe this behavior in the write
confirmation. No background action may create another watch.

The desktop main process persists pending references in its profile and
rechecks workspace, extension, permissions and model identity. It defers
while the task is busy or delivery is paused. A deterministic composer
receipt prevents replay on restart. The analysis turn carries an extension
badge, uses the original model in read-only mode and has no extension tool
channel. It may present the original task surface for a new user decision.
Pending watches expire after seven days. Model failure after admission is a
failed turn and is never a reason to replay the original operation.

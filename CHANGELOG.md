# Changelog

## 5.1.0

For KratosJs 5.1 (`@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` `^5.1.0`).

### Changed

- The role form's two `role` fields use core's declarative `when.operation('view')` instead of function
  conditions, so the roles pages work under an admin Content-Security-Policy without `'unsafe-eval'` (a function
  condition is compiled in the browser with `new Function`, which such a policy refuses).

## 5.0.0

For KratosJs 5 (`@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` `^5.0.0`). For
KratosJs 4, stay on `4.x`.

### Action needed

- Upgrade `@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` to `^5.0.0` together with
  this plugin.
- **Exports need `export: true`.** A resource's `export` grant (with `access` and `read`) now
  decides core's plain export and every export action (an action that `exportsTo(format)`, such
  as the CSV plugin's `exportCsv` and `exportCsvSelected`). Naming those actions in `actions` no
  longer grants them: give roles that export `export: true`. A table with export actions for
  the format is exported only through them: core 5.0 answers a plain export of it (no `action`)
  with `400 export_action_required`.
- **Row and bulk actions need only `read` and the action.** Core 5 checks an action's records as
  the `'action'` operation (it was `'update'`): a role no longer needs `update` to run a granted
  action. An action declared `.writes()` still needs `update`. Drop `update` from roles that only
  had it to run actions.
- **Widgets answer `403`.** `POST /:slug/widgets` answers `403 widget_denied` when the role may see
  none of the table's widgets or asks by name for one it may not see (it answered an empty list).
  Grant each widget the role's dashboard asks for.
- **Role slugs never change.** A rename keeps the slug (it was made again from the new name, so
  a rename could break code that checks slugs, or collide); an update that sends another slug is
  refused (`400 role_slug_fixed`), a name with no letters is refused (`400 role_slug_invalid`).
- **A role in use cannot be deleted** (`409 role_in_use`); move its users first. A super admin
  role cannot be deleted (`403 super_admin_role`).
- **The editor's save** refuses a role that does not exist (`404 role_not_found`; it created
  one), a body role other than the query's (`400 role_mismatch`) and a super admin role
  (`400 super_admin_role`). It now runs the `admin-roles` resource's update hooks: check your
  hooks on `AdminPermissionsResource` for code that assumed a form submit.
- **Page block keys.** A block without a title, label or name was keyed by its position (`"0"`,
  `"1"`), which collided between blocks and changed when blocks moved: it is now keyed by the form
  block's name, the table's resource (`TableBlock.forResource('orders')` → `orders`), an id or a
  name, else `block-<type>`. Saved `pages[slug].blocks` entries under a number no longer match:
  save the page's blocks again in the editor.
- **Super admin by id everywhere.** Code that compared `user.role === 'admin'` (a slug) never
  matched since roles became ids; the plugin's own checks now all go through the role record
  (configured id, or slug `admin`). Use `isSuperAdmin(user)` in your code.
- **Saving permissions needs a recent confirmation.** The editor's save goes through core's
  `requireFreshAuth` with the action `'permissions.save'` by default: a super admin whose sign-in
  or last confirmation is older than 5 minutes gets `403 fresh_auth_required`, and the admin
  panel asks them to confirm. Tune it in `auth({ freshAuth: { require: { 'permissions.save': … } } })`,
  or turn it off with `false` there or `new PermissionsPlugin({ requireFreshAuth: false })`.
  Scripts and tests that save as an `actingAs` user (never fresh) need one of those, or a
  `POST /auth/confirm` first. **Giving a user a role** through a user resource (or creating a
  user with one) needs the same confirmation, by the same setting: a stale super admin session
  could otherwise make any account a super admin.
- You can remove `extendUser: user => ({ role: user.role })` from your auth config: the plugin
  adds the role id itself (see Added). Keep it if you use a custom user source.

### Added

- The signed-in user gets `role` (the role id) from the plugin, for every auth user source that
  loads the user entity; an app's own `role` wins. A source that does not load it is reported at
  start, and a signed-in user without a role is logged once. (Gamnoid #29)
- `fields` and `columns` accept `'all'`/`true`, `'editable'`, `'readonly'`, `'hidden'`,
  `'none'`/`false` for every name at once, documented with the deny-by-default rule; the editor
  shows them as levels and keeps them when one field changes. (Gamnoid #30)
- `export` grant per resource, with an **Export** toggle in the editor for tables that have
  export actions; data filtering for core 5's `'action'` and `'export'` operations.
- `fixedRoles: true`: no role can be created, deleted or renamed, super admins included.
  (Gamnoid #37)
- Fresh auth for the editor's save, on by default (core's `'permissions.save'`); the
  `requireFreshAuth` option takes `true`, `false` or `{ within, methods }` (`within` a duration
  string or milliseconds). (Gamnoid #36)
- `entities(driver)`, `migrations` and `roleColumnMigration({ table })` for apps that run their
  own migrations; the role column migration matches the schema MikroORM generates on PostgreSQL,
  MySQL/MariaDB and SQLite. (Gamnoid #33)
- `blockIdentifier(block)` and `isSuperAdminRole(record)` exports.

### Fixed

- The editor showed `'all'`, `'editable'` and `'readonly'` fields as hidden, and saving after
  one change hid the others. (Gamnoid #30)
- The editor's save wrote with the EntityManager, so resource hooks (audit, validation) did not
  run; it created unknown roles and put the role into the redirect unencoded. (Gamnoid #36)
- `editPermissions` and the role list compared the slug with `admin` only: a super admin role
  configured by id showed up in the editor. (Gamnoid #37)
- Denied widgets were answered with an empty list instead of `403`. (Gamnoid #41)
- The `'action'` and `'export'` operations of core 5 were allowed without a grant (unknown
  operations are now denied).
- `TableBlock.forResource()` blocks were not found by their resource, and blocks without a title
  shared index keys with a form's result blocks.
- The editor showed the tabs of a role without `tabs` (every tab allowed) as unchecked, and its
  next save wrote `tabs: []`, which hides every tab. It now shows them allowed and keeps the
  others allowed when one is unchecked.
- `AdminPermissions.description` is `text`, as the plugin's migration creates it; with
  `updateSchema`, a `varchar(255)` column made by 4.x is widened to `text`.

## 4.0.0

For KratosJs 4 (`@maxal_studio/kratosjs` `^4.0.0`). For KratosJs 3, stay on `3.x`.

### License

- MIT (was ISC), with a `LICENSE` file in the package.

### Action needed

- Check roles that hide table columns. Table-only columns (computed or `getStateUsing` columns that are not form fields) the role can't see, or that are missing from the role's saved `columns`, are now removed from `/list` answers and from exports, and from single records (view, edit). A column missing from a role's permissions is hidden: grant each column the role needs.
- Any create that sets a user's `role` is refused with `403` unless the request's user is a super admin, and a create with no request user counts as not a super admin. This covers seeders and scripts that create users through the resource pipeline (`panel.createResourceInstance(...)`), custom actions and relation creates run by staff who aren't super admins, and user forms whose `role` select has a default value (a non-super-admin creating a user gets `403` unless the field is cleared). Seed users and their roles with the EntityManager directly (`em.create(User, { ..., role })`, as in the README), which doesn't run resource hooks; give user forms no default role.
- Upgrade `@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` to `^4.0.0` together with this plugin.
- Only super admins can now manage roles (see Security). Make sure the staff who manage roles have a super-admin role (slug `admin`, or an id in `superAdminRoleIds` / `markSuperAdminRole()`).

### Security

- Column permissions now also remove the values of table-only columns (columns that are not form fields) and of dotted columns (`team.budget`) from the records the API sends. Before, a hidden `salary` column disappeared from the table but its value was still in the list response.
- The Permissions page and its `/permissions/*` API answer `403` unless the user is a super admin. Before, any signed-in user could read and rewrite every role's permissions.
- The roles resource (`admin-roles`) is hidden from, and refuses create, edit, delete and actions by, every role but super admins, whatever was granted.
- On the user resource, only a super admin can set or change a user's `role`. An unchanged role passes. The rule covers every resource on the user entity, also one registered after the plugin (by a plugin later in `panel.plugins([...])`): those are guarded when the panel boots.
- Only a super admin can edit or delete a super admin user. Before, a role allowed to edit users could change a super admin's password or email and sign in as them.

### Fixed

- The migrations run on PostgreSQL and SQLite as well as MySQL and MariaDB (they used MySQL-only
  SQL; `{ migrate: false, updateSchema: true }` is no longer needed there). Tested on all three.
- The migration uses core's `sqlDialect()` (the plugin's own `dialect.ts` is gone) and is
  tested to run again when the table is already there.

- Updating a role no longer prints the submitted data to the console.
- The `/permissions/*` API sent the raw database error message on a 500 (`ER_ACCESS_DENIED …`).
  Errors now answer in the panel's error shape (`{ message, code, requestId }`, through
  `panel.http({ formatError })`); unexpected ones say "Internal server error" and go to the
  panel's logger.
- The plugin's warnings go to `panel.logger()` instead of `console`.

### Added

- `superAdminOnly` route middleware and `roleAssignmentHooks()` are exported.
- Tests for the rules above.

### Documentation

- README: the client loads itself in CLI-scaffolded apps, the super-admin rules and the database note.

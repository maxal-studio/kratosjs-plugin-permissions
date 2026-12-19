# Changelog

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

# Changelog

## 4.0.0

For KratosJs 4 (`@maxal_studio/kratosjs` `^4.0.0`). For KratosJs 3, stay on `3.x`.

### Action needed

- Check roles that hide table columns: a single record (view, edit) now also leaves out a table-only column the role can't see, and a column missing from a role's permissions is hidden there too.
- Upgrade `@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` to `^4.0.0` together with this plugin.
- Only super admins can now manage roles (see Security). Make sure the staff who manage roles have a super-admin role (slug `admin`, or an id in `superAdminRoleIds` / `markSuperAdminRole()`).
- On PostgreSQL or SQLite, start the panel with `{ migrate: false, updateSchema: true }`: the bundled migration is written for MySQL and MariaDB (the README used to say PostgreSQL was supported).

### Security

- Column permissions now also remove the values of table-only columns (columns that are not form fields) and of dotted columns (`team.budget`) from the records the API sends. Before, a hidden `salary` column disappeared from the table but its value was still in the list response.
- The Permissions page and its `/permissions/*` API answer `403` unless the user is a super admin. Before, any signed-in user could read and rewrite every role's permissions.
- The roles resource (`admin-roles`) is hidden from, and refuses create, edit, delete and actions by, every role but super admins, whatever was granted.
- On the user resource, only a super admin can set or change a user's `role`. An unchanged role passes.
- Only a super admin can edit or delete a super admin user. Before, a role allowed to edit users could change a super admin's password or email and sign in as them.

### Fixed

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

# @maxal_studio/kratosjs-plugin-permissions

Adds **role-based permissions** to a KratosJs admin panel. You get a visual
**Permissions** page where you define roles and grant each one access to resources
(actions, tabs, widgets) and pages (blocks). Works on both MongoDB and SQL.

![General](./images/permissions_1.png)

![Resource](./images/permissions_2.png)

When registered, the plugin attaches a nullable `role` **relation**
(`User` → `AdminPermissions`) to your user entity, so a user references its role by
**id**. The base KratosJs app templates no longer ship a hardcoded `role` field — the
role concept comes entirely from this plugin.

## Install

```bash
npm install @maxal_studio/kratosjs-plugin-permissions
```

Version 5 needs `@maxal_studio/kratosjs` and `@maxal_studio/kratosjs-react` `^5.0.0`. For
KratosJs 4, install `@maxal_studio/kratosjs-plugin-permissions@4`. Upgrading: see the
[changelog](./CHANGELOG.md) ("Action needed").

## Register

**Server** (`src/index.ts`):

```ts
import { PermissionsPlugin } from "@maxal_studio/kratosjs-plugin-permissions";

Panel.make("admin")
  // ...
  .plugins([new PermissionsPlugin()]);
```

The plugin attaches the `role` relation to the entity named `User` by default. If your
user entity has a different name, pass it: `new PermissionsPlugin({ userEntityName: 'Account' })`.
The entity is found on the user's resource (register it **before** the plugin) or on your
auth user source (`entityUsers({ entity: User })`).

Options:

| Option              | Default | What                                                                                       |
| ------------------- | ------- | ------------------------------------------------------------------------------------------ |
| `superAdminRoleIds` | none    | Role ids whose users are super admins (also `PermissionsPlugin.markSuperAdminRole(id)`)    |
| `userEntityName`    | `User`  | The user entity the `role` relation goes on                                                |
| `fixedRoles`        | `false` | Nobody may create, delete or rename roles ([Roles](#roles))                                |
| `requireFreshAuth`  | `true`  | Saving permissions needs a recent sign-in or confirmation ([The editor's save](#the-editors-save)) |

**Client:** nothing to do in an app scaffolded by the KratosJs CLI: the plugin declares its
client (the Permissions page) in `package.json`, and the admin entry's `virtual:kratos-client`
import bundles it. If your admin entry lists plugins by hand, add
`@maxal_studio/kratosjs-plugin-permissions/client` to `mountAdminPanel({ plugins: [...] })`.

## Add the role field to your user resource

The plugin adds the relation to the entity but does not modify your resource — add the
**Role** select and column yourself (`src/resources/UserResource.ts`):

```ts
import { SelectInput, TextColumn } from '@maxal_studio/kratosjs';

// in form():
SelectInput.make('role').label('Role').relationship('role', 'name', 'admin-roles'),

// in table().columns():
TextColumn.make('role.name').label('Role').badge(),
```

`relationship('role', 'name', 'admin-roles')` populates the dropdown from the roles you
create on the Permissions page (slug `admin-roles`) and stores the selected role's **id**
on the user.

## The role on the signed-in user

The plugin puts the user's role id on the signed-in user (`req.authUser.role`,
`GET /auth/me`) for every auth user source that loads the user entity
(`entityUsers({ entity: User })`, the default). You do not need `extendUser` for it; an
`extendUser` or `serializeUser` that returns `role` itself still wins.

A user source that does not load the user entity (your own `defineUserSource`, or a 4.x
`getUserById`) must return `role` (the role id) itself: the plugin warns about such a source
at start. A signed-in user without a role is denied every resource and page, and the plugin
logs it once per user (`Signed-in user 7 has no role: …`).

The user is read again on every request (sessions and tokens alike), so a role change applies
at the next request; with `auth({ cacheMs })` a session keeps the user it cached for up to
`cacheMs`.

## Super admins

A super admin bypasses every permission check, and only a super admin manages roles:

- the **Permissions** page and its `/permissions/*` API answer `403` to everyone else;
- the roles resource (`admin-roles`) is hidden from other roles and refuses their create,
  edit, delete and actions, whatever the role was granted;
- on every resource on the user entity, only a super admin can set or change a user's `role`
  (an unchanged role passes, so other staff can still edit users they may edit). A create
  that sets a role answers `403` unless the request's user is a super admin; with no request
  user (a script calling `panel.createResourceInstance(...)`) it is refused too. Resources on
  the user entity that another plugin registers later are guarded when the panel boots;
- only a super admin can edit or delete a super admin user: a role that may edit users can't
  change a super admin's password or email to take over the account.

A role that could edit roles, or its own `role`, could grant itself anything: these rules hold
regardless of the permissions you save. A role is a super admin when its id is
configured, or — by default — when its slug (`AdminPermissions.role`) is `admin`. Every check
uses this one rule (the hooks, the editor's role list, the `editPermissions` action, deletes).

```ts
// By id, when known up front:
.plugins([new PermissionsPlugin({ superAdminRoleIds: [1] })]);

// Or register the id at runtime (e.g. from a seeder, once it exists):
PermissionsPlugin.markSuperAdminRole(adminRole.id);
```

Because a create that sets a role needs a super-admin user:

- seed users and roles with the EntityManager directly (as below): it doesn't run resource
  hooks. A seeder that creates users through the resource pipeline with a `role` gets `403`;
- give the user form's `role` select no default value: with one, a user manager who isn't a
  super admin gets `403` on create unless they clear the field;
- custom actions and relation creates that set a role must be run by a super admin;
- a super admin who changes a role through the resource needs a recent sign-in or
  confirmation ([The editor's save](#the-editors-save)).

Seed an admin role and link your admin user to it (`src/index.ts` start callback):

```ts
const AdminPermissions = PermissionsPlugin.getEntity();
let adminRole = await em.findOne(AdminPermissions, { role: "admin" });
if (!adminRole) {
  adminRole = em.create(AdminPermissions, {
    role: "admin",
    name: "Admin",
    description: "Full access",
    resources: {},
    pages: {},
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await em.persist(adminRole);
  await em.flush();
}
PermissionsPlugin.markSuperAdminRole(adminRole.id);

const admin = await em.findOne(User, { email: "admin@example.com" });
if (admin && !(admin as any).role) {
  (admin as any).role = adminRole;
  await em.flush();
}
```

## Migrations

On SQL the plugin registers its migration (the `admin_permissions` table, on MySQL, MariaDB,
PostgreSQL or SQLite), which runs on start. The `role_id` column on **your** user table is
yours: add it with `roleColumnMigration`, or let `updateSchema` create it.

An app that runs its own migrations (`panel.orm(config, { migrate: false, updateSchema: false })`)
lists them itself:

```ts
import { entities, migrations, roleColumnMigration } from "@maxal_studio/kratosjs-plugin-permissions";

const migrationsList = [
  ...appMigrations, // the one that creates the `user` table first
  ...migrations, // admin_permissions
  roleColumnMigration({ table: "user" }), // user.role_id, its index and foreign key
].map((Migration) => ({ name: Migration.name, class: Migration }));

// The plugin's entities for your MikroORM CLI config or a schema test:
const ormEntities = [...appEntities, ...entities("sql")];
```

Add `roleColumnMigration` only where the user table has no `role_id` yet: a database that
`updateSchema` (or a migration of your own) already gave the column would fail on it.

`roleColumnMigration({ table, column = 'role_id', name })` adds a nullable column with a
foreign key to `admin_permissions(id)` (`on delete set null`) and, on MySQL/MariaDB and
SQLite, an index, named as MikroORM names them (`user_role_id_foreign`, `user_role_id_index`),
so a later schema diff finds nothing to change. Its class is named
`Migration20261221000000PermissionsRoleColumn<Table>`: migrations run once per name.

## What a role grants

A role is an `AdminPermissions` row: `resources[slug]` and `pages[slug]`. The editor writes
them; you can also seed them. **Everything is denied unless granted.**

```ts
resources: {
  posts: {
    access: true,            // in the navigation and reachable; every other grant needs it
    read: true, create: false, update: false, delete: false,
    export: true,            // export rows (needs read): the plain export and every export action
    fields: "readonly",      // form fields: see below
    columns: { title: "readonly", status: "editable" }, // table columns: see below
    actions: ["publish"],    // row, bulk and header actions by name
    widgets: ["total"],      // table widgets by name
    tabs: ["drafts"],        // table tabs by key; left out: every tab
  },
},
pages: {
  reports: { access: true, blocks: { "Monthly revenue": false } }, // blocks: visible unless false
},
```

### Fields and columns

`fields` (form fields) and `columns` (table columns, extra fields, populate paths) are **denied
by default**: a role with `read: true` and no `fields`/`columns` sees records with every value
removed, and a create with `create: true` but no editable fields saves nothing it sent. Give
each role what it needs, per name or for all at once:

| Value                               | Means                                                       |
| ----------------------------------- | ----------------------------------------------------------- |
| left out                            | every one hidden                                            |
| `'all'` or `true`                   | every one editable                                          |
| `'editable'`, `'readonly'`, `'hidden'` | that level for every one                                 |
| `'none'` or `false`                 | every one hidden                                            |
| `{ title: 'readonly', … }`          | per name; a name not in the map is hidden                   |

The editor shows a shorthand as the level of each field; changing one field writes the map
(the others keep the shorthand's level).

The permissions apply to the record data the API sends, not only to the form and table it
shows:

- lists and exports send the columns the role may see (a form-only field follows its field
  permission; a table-only column, such as a computed or `getStateUsing` one, is removed
  when the role can't see it or its saved `columns` don't list it);
- a single record (view, edit) and an action's records follow the fields the role may see (a
  table-only column follows its column permission);
- a hidden dotted column (`team.budget`) removes that value from the populated relation;
- values under names that are neither form fields nor columns (computed values, values a
  hook adds) pass unchanged. Super admins get everything.

Writes validate against the form the role sees: a hidden or read-only field cannot be set.

### Actions

Row, bulk and header actions are **denied by default**: grant each by name in `actions`. A
row or bulk action runs on the records it was given when the role has `read` and the action
(core checks the records as the `'action'` operation): it does not need `update`. An action
declared `.writes()` also needs `update`.

### Exports

Exporting needs `export: true` (with `access` and `read`). It covers core's plain
`POST /:slug/export` and every **export action**, an action that `exportsTo(format)`, such as
the CSV plugin's **Export** and **Export selected**: the role sees and runs them with the
grant, and naming them in `actions` does not grant them. The rows exported follow the role's
columns. The editor shows an **Export** toggle for tables that have export actions. A table
with export actions for a format is exported through one of them (`{ format, action }`): core
5.0 answers a plain export of it (no `action`) with `400 export_action_required`, whatever the
grant; the plain export is for tables without export actions.

### Widgets

Table widgets are **denied by default**: grant each by name in `widgets`. The widgets request
(`POST /:slug/widgets`) answers `403` with code `widget_denied` when the role may see none of
the table's widgets, or when it asks by name (`names`) for one it may not see; the widgets it
may see answer as before.

### Tabs and page blocks

These two are **allowed by default**: `tabs` left out shows every tab (the editor shows them
checked, and keeps the others allowed when you uncheck one), and a page block is
visible unless its key is set to `false` (or `'hidden'`). A block's key is its title; for a
widget block its label or name; else the form block's name, the table's resource
(`TableBlock.forResource('orders')` → `orders`), an explicit id or name; else
`block-<type>`. The filter and the editor use the same key. Titles that are translated change
with the locale: give blocks you restrict an id or a name.

## Roles

Roles are the `admin-roles` resource (super admins only).

- A role's **slug** (`role`) is made from its name when it is created (lowercase, letters and
  `_`), and never changes after: a rename keeps it, and an update that sends another slug is
  refused (`400 role_slug_fixed`). A name with no letters is refused (`400 role_slug_invalid`).
- A role that users still have cannot be deleted (`409 role_in_use`), nor can a super admin
  role (`403 super_admin_role`).
- `new PermissionsPlugin({ fixedRoles: true })`: for apps whose code maps slugs to powers.
  Nobody, super admins included, may create, delete or rename a role (`403 roles_fixed`; the
  create and delete buttons are gone). Descriptions and permissions can still be edited.

## The editor's save

The Permissions page saves with `POST <api>/permissions/save?role=<slug>` (super admins only).
The save goes through the `admin-roles` resource's update, so its hooks run, yours included:

```ts
panel.registerResourceHooks(AdminPermissionsResource, {
  beforeUpdate: [async (ctx) => {
    // ctx.input.data[0].resources / .pages: the permissions being saved; ctx.user: who saves
  }],
  afterUpdate: [async (ctx) => { /* audit, end the role's sessions, … */ }],
});
```

It refuses a role that does not exist (`404 role_not_found`: create roles on the roles page),
a body role other than the query's (`400 role_mismatch`) and a super admin role
(`400 super_admin_role`: it has every permission).

The save needs a recent sign-in or confirmation of the super admin (core's
`requireFreshAuth` with the action `'permissions.save'`, 5 minutes by default). A save without
one answers `403 fresh_auth_required`; the admin panel then asks the user to confirm (password,
or a code with the 2FA plugin) and sends the save again. Tune or turn it off in the app's auth
config, with the rest of core's fresh-auth list:

```ts
panel.auth({
  // …
  freshAuth: { require: { 'permissions.save': { within: '10m', methods: ['totp'] } } }, // or false
});
```

Or here: `new PermissionsPlugin({ requireFreshAuth: { within: '5m', methods: ['totp'] } })` sets
the options for the save (the app's `'permissions.save'` setting then does not apply), and
`requireFreshAuth: false` turns it off.

**Giving a user a role needs the same confirmation.** A role change through a user resource
(the role select), or a new user created with a role, by a super admin answers
`403 fresh_auth_required` without a recent sign-in or confirmation: otherwise a stale super
admin session could make any account a super admin while the editor's save was guarded. Other
edits of a user, and the role resent unchanged, need none. The same setting applies
(`'permissions.save'`, or the plugin's `requireFreshAuth`); writes from your own code outside a
request are not checked.

## Disabling / uninstalling the plugin

The plugin attaches the `role` relation to your user entity at runtime, so the schema
generator creates a `role_id` **column**, an **index** (`user_role_id_index`) and a
**foreign key** (`user_role_id_foreign`) on the `user` table (or `roleColumnMigration` did).

When you disable the plugin, its code no longer runs, so it can't clean those up. On the
next boot the schema generator tries to drop the leftover index and fails, because
MySQL/InnoDB won't drop an index that a foreign key still depends on:

```
DriverException: Cannot drop index 'user_role_id_index': needed in a foreign key constraint
```

Before disabling the plugin, drop the foreign key **first** (which then lets the column and
index go). On SQL run:

```sql
-- Confirm the constraint name (usually user_role_id_foreign):
SELECT CONSTRAINT_NAME
FROM information_schema.KEY_COLUMN_USAGE
WHERE TABLE_NAME = 'user'
  AND COLUMN_NAME = 'role_id'
  AND REFERENCED_TABLE_NAME IS NOT NULL;

-- Then drop the FK and the column (dropping the column removes its index):
ALTER TABLE `user` DROP FOREIGN KEY `user_role_id_foreign`;
ALTER TABLE `user` DROP COLUMN `role_id`;
```

Optionally drop the plugin's own table too if you no longer need the role data:

```sql
DROP TABLE IF EXISTS `admin_permissions`;
```

After the foreign key is removed, the panel starts cleanly with the plugin disabled. If
you already hit the error, running the SQL above resolves it — the failing schema step no
longer has an orphaned index to drop.

## License

[MIT](./LICENSE)

import type { EntitySchema } from '@mikro-orm/core';
import type { DriverKind } from '@maxal_studio/kratosjs';
import { createAdminPermissionsEntity, type IAdminPermissions } from './entities/AdminPermissions';
import { Migration20250103000002CreateAdminPermissions } from './migrations/sql/Migration20250103000002CreateAdminPermissions';

/**
 * The plugin's entities for a driver, for an app that builds its own MikroORM (its CLI
 * config, a schema test). The plugin registers its own with the panel at `register()`.
 */
export function entities(driver: DriverKind = 'sql'): EntitySchema<IAdminPermissions>[] {
	return [createAdminPermissionsEntity(driver)];
}

/**
 * The plugin's SQL migrations (MySQL/MariaDB, PostgreSQL, SQLite), in order, for an app that
 * runs its own migrations (`migrate: false`). Add `roleColumnMigration({ table })` after them
 * for the `role_id` column on the user table. The plugin also registers these with the
 * panel; a migration listed twice runs once (by class name).
 */
export const migrations = [Migration20250103000002CreateAdminPermissions];

export { Migration20250103000002CreateAdminPermissions };

import { EntitySchema } from '@mikro-orm/core';
import { idProps, DriverKind } from '@maxal_studio/kratosjs';

/** A field's (or column's) level for a role. */
export type FieldLevel = 'hidden' | 'readonly' | 'editable';

/**
 * A role's `fields` or `columns`. Deny by default: left out, none are visible.
 * - `'all'` or `true`: every one editable; `'none'` or `false`: none;
 * - `'editable'`, `'readonly'`, `'hidden'`: that level for every one;
 * - a map `{ name: level }`: per name, and a name not in the map is hidden.
 */
export type FieldPermissions = Record<string, FieldLevel> | boolean | 'all' | 'none' | FieldLevel;

export interface ResourcePermission {
	/** Shown in the navigation and reachable at all; every other grant needs it. */
	access: boolean;
	create: boolean;
	read: boolean;
	update: boolean;
	delete: boolean;
	/**
	 * Export rows (core's `'export'` operation): the plain export and every export action
	 * (`exportsTo(format)`, e.g. the CSV plugin's buttons). Needs `read`. Since 5.0; before,
	 * an export was granted by naming it in `actions`.
	 */
	export?: boolean;
	/** Form fields (deny by default, see {@link FieldPermissions}). */
	fields?: FieldPermissions;
	/** Table columns, extra fields and populate paths (deny by default). */
	columns?: FieldPermissions;
	/** Row, bulk and header actions by name (deny by default). Export actions follow `export`. */
	actions?: string[] | Record<string, boolean>;
	/** Table widgets by name (deny by default: `POST /:slug/widgets` answers 403 `widget_denied`). */
	widgets?: string[] | Record<string, boolean>;
	/** Table tabs by key: every tab when left out. */
	tabs?: string[];
}

export interface PagePermission {
	access: boolean;
	/** Blocks by key (`blockIdentifier`): every block is visible unless its key is `false`/`'hidden'`. */
	blocks?: Record<string, 'hidden' | 'visible' | boolean>;
}

export interface IAdminPermissions {
	id: number | string;
	role: string;
	name: string;
	description: string;
	resources?: Record<string, ResourcePermission>;
	pages?: Record<string, PagePermission>;
	createdAt: Date;
	updatedAt: Date;
}

/**
 * Build the AdminPermissions entity for the active database driver.
 */
export function createAdminPermissionsEntity(driver: DriverKind): EntitySchema<IAdminPermissions> {
	return new EntitySchema<IAdminPermissions>({
		name: 'AdminPermissions',
		properties: {
			...idProps(driver),
			role: { type: 'string', unique: true },
			name: { type: 'string' },
			// text, as the migration creates it (a varchar(255) here made schema diffs on PostgreSQL and MySQL)
			description: { type: 'text' },
			resources: { type: 'json', nullable: true },
			pages: { type: 'json', nullable: true },
			createdAt: { type: 'Date', onCreate: () => new Date() },
			updatedAt: {
				type: 'Date',
				onCreate: () => new Date(),
				onUpdate: () => new Date(),
			},
		} as any,
	});
}

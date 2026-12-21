import { Migration } from '@mikro-orm/migrations';
import { sqlDialect } from '@maxal_studio/kratosjs';

export interface RoleColumnMigrationOptions {
	/** The app's user table (e.g. `user`). */
	table: string;
	/** The column, `role_id` by default (what MikroORM names the `role` relation's column). */
	column?: string;
	/**
	 * The migration's class name: migrations run once per name, so it must be unique and never
	 * change. Default `Migration20261221000000PermissionsRoleColumn<Table>` (the table in
	 * PascalCase).
	 */
	name?: string;
}

const identifier = /^[A-Za-z_][A-Za-z0-9_]*$/;

function pascal(value: string): string {
	return value
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean)
		.map(part => part[0].toUpperCase() + part.slice(1))
		.join('');
}

/**
 * A migration that adds the plugin's `role_id` column to the app's user table: nullable, with
 * a foreign key to `admin_permissions(id)` (`on delete set null`) and, on MySQL/MariaDB and
 * SQLite, an index, as MikroORM 7 makes them (`<table>_role_id_foreign`,
 * `<table>_role_id_index`), so a later schema diff finds nothing to change. For an app that runs its own migrations
 * (`panel.orm(config, { migrate: false, updateSchema: false })`); list it after the plugin's
 * `migrations` (the table it references) and after the migration that creates the user table.
 *
 * ```ts
 * import { migrations, roleColumnMigration } from '@maxal_studio/kratosjs-plugin-permissions';
 * const list = [...appMigrations, ...migrations, roleColumnMigration({ table: 'user' })];
 * ```
 */
export function roleColumnMigration(options: RoleColumnMigrationOptions): typeof Migration {
	const table = options?.table;
	const column = options?.column ?? 'role_id';
	if (!table || !identifier.test(table)) {
		throw new Error(`[PermissionsPlugin] roleColumnMigration: "${table}" is not a table name`);
	}
	if (!identifier.test(column)) {
		throw new Error(`[PermissionsPlugin] roleColumnMigration: "${column}" is not a column name`);
	}
	const name = options.name ?? `Migration20261221000000PermissionsRoleColumn${pascal(table)}`;
	if (!identifier.test(name)) {
		throw new Error(`[PermissionsPlugin] roleColumnMigration: "${name}" is not a class name`);
	}
	const index = `${table}_${column}_index`;
	const foreign = `${table}_${column}_foreign`;

	class RoleColumnMigration extends Migration {
		async up(): Promise<void> {
			const dialect = sqlDialect(this.driver.getPlatform());
			if (dialect === 'postgresql') {
				this.addSql(`alter table "${table}" add column "${column}" int null;`);
				this.addSql(
					`alter table "${table}" add constraint "${foreign}" foreign key ("${column}") references "admin_permissions" ("id") on delete set null;`,
				);
				return;
			}
			if (dialect === 'sqlite') {
				// SQLite adds a column with its reference, but cannot add a named constraint later
				this.addSql(
					`alter table \`${table}\` add column \`${column}\` integer null constraint \`${foreign}\` references \`admin_permissions\` (\`id\`) on delete set null;`,
				);
				this.addSql(`create index \`${index}\` on \`${table}\` (\`${column}\`);`);
				return;
			}
			this.addSql(`alter table \`${table}\` add \`${column}\` int unsigned null;`);
			this.addSql(`alter table \`${table}\` add index \`${index}\`(\`${column}\`);`);
			this.addSql(
				`alter table \`${table}\` add constraint \`${foreign}\` foreign key (\`${column}\`) references \`admin_permissions\` (\`id\`) on delete set null;`,
			);
		}

		async down(): Promise<void> {
			const dialect = sqlDialect(this.driver.getPlatform());
			if (dialect === 'postgresql') {
				this.addSql(`alter table "${table}" drop constraint "${foreign}";`);
				this.addSql(`alter table "${table}" drop column "${column}";`);
				return;
			}
			if (dialect === 'sqlite') {
				this.addSql(`drop index \`${index}\`;`);
				this.addSql(`alter table \`${table}\` drop column \`${column}\`;`);
				return;
			}
			this.addSql(`alter table \`${table}\` drop foreign key \`${foreign}\`;`);
			this.addSql(`alter table \`${table}\` drop index \`${index}\`;`);
			this.addSql(`alter table \`${table}\` drop column \`${column}\`;`);
		}
	}
	Object.defineProperty(RoleColumnMigration, 'name', { value: name });
	return RoleColumnMigration;
}

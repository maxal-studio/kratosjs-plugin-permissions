import { EntitySchema, MikroORM } from '@mikro-orm/core';
import { Migration } from '@mikro-orm/migrations';
import { Migrator } from '@mikro-orm/migrations';
import { MySqlDriver } from '@mikro-orm/mysql';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { SqliteDriver } from '@mikro-orm/sqlite';
import { sqlDialect } from '@maxal_studio/kratosjs';
import { describe, expect, it } from 'vitest';
import * as barrel from '../../index';

/**
 * Gamnoid #33: an app that runs its own migrations (`migrate: false, updateSchema: false`)
 * had no migration for the plugin's table or for the `role_id` column the plugin's relation
 * needs on the app's user table. The barrel now exports the entities, the migrations and a
 * `roleColumnMigration` factory; after them the schema matches the entities (no diff).
 */
const databases = [
	{ name: 'sqlite', options: { driver: SqliteDriver, dbName: ':memory:' } },
	...(process.env.TEST_POSTGRES_URL
		? [{ name: 'postgresql', options: { driver: PostgreSqlDriver, clientUrl: process.env.TEST_POSTGRES_URL } }]
		: []),
	...(process.env.TEST_MYSQL_URL
		? [{ name: 'mysql', options: { driver: MySqlDriver, clientUrl: process.env.TEST_MYSQL_URL } }]
		: []),
];

/** The app's own migration: its user table, without a role. */
class Migration20240101000000AppUsers extends Migration {
	async up(): Promise<void> {
		const dialect = sqlDialect(this.driver.getPlatform());
		if (dialect === 'postgresql') {
			this.addSql('create table "account" ("id" serial primary key, "email" varchar(255) not null);');
		} else if (dialect === 'sqlite') {
			this.addSql(
				'create table `account` (`id` integer not null primary key autoincrement, `email` text not null);',
			);
		} else {
			this.addSql(
				'create table `account` (`id` int unsigned not null auto_increment primary key, `email` varchar(255) not null) default character set utf8mb4 engine = InnoDB;',
			);
		}
	}
	async down(): Promise<void> {
		this.addSql('drop table if exists account;');
	}
}

describe('the barrel exports what an app needs to migrate itself', () => {
	it('entities, migrations and roleColumnMigration', () => {
		const b = barrel as any;
		expect(typeof b.entities).toBe('function');
		expect(b.entities('sql').map((e: any) => e.meta.className)).toEqual(['AdminPermissions']);
		expect(b.migrations.map((m: any) => m.name)).toEqual(['Migration20250103000002CreateAdminPermissions']);
		expect(typeof b.roleColumnMigration).toBe('function');
	});

	it('roleColumnMigration names its class after the table (unique, stable)', () => {
		const b = barrel as any;
		expect(b.roleColumnMigration({ table: 'account' }).name).toBe(
			'Migration20261221000000PermissionsRoleColumnAccount',
		);
		expect(b.roleColumnMigration({ table: 'staff_users' }).name).toBe(
			'Migration20261221000000PermissionsRoleColumnStaffUsers',
		);
	});
});

describe.each(databases)('roleColumnMigration on $name', ({ options }) => {
	it("adds role_id to the app's user table; the schema then matches the entities", async () => {
		const b = barrel as any;
		const [AdminPermissions] = b.entities('sql');
		const Account = new EntitySchema<any>({
			name: 'Account',
			tableName: 'account',
			properties: {
				id: { type: 'number', primary: true, autoincrement: true },
				email: { type: 'string' },
				role: { kind: 'm:1', entity: () => AdminPermissions, nullable: true },
			} as any,
		});
		const list = [Migration20240101000000AppUsers, ...b.migrations, b.roleColumnMigration({ table: 'account' })];
		const orm = await MikroORM.init({
			...(options as any),
			entities: [Account, AdminPermissions],
			extensions: [Migrator],
			allowGlobalContext: true,
			migrations: {
				tableName: 'role_column_migrations_test',
				snapshot: false,
				migrationsList: list.map((MigrationClass: any) => ({
					name: MigrationClass.name,
					class: MigrationClass,
				})),
			},
		});
		try {
			await orm.migrator.up();
			const diff = (await orm.schema.getUpdateSchemaSQL({ wrap: false })).trim();
			expect(diff).toBe('');

			const em = orm.em.fork();
			const role: any = em.create(AdminPermissions, { role: 'editor', name: 'Editor', description: 'x' });
			em.create(Account, { email: 'ada@example.com', role });
			await em.flush();
			const [account] = await orm.em.fork().find(Account, {}, { populate: ['role'] as any });
			expect((account as any).role.role).toBe('editor');

			// Down of the role column only: the column goes, the users and their table stay
			await orm.migrator.down();
			const kept = await orm.em.fork().getConnection().execute('select email from account');
			expect(kept.map((row: any) => row.email)).toEqual(['ada@example.com']);
			const after = (await orm.schema.getUpdateSchemaSQL({ wrap: false })).toLowerCase();
			expect(after).toContain('role_id');
			expect(after).not.toContain('create table');
			await orm.migrator.down({ to: 0 });
		} finally {
			await orm.schema.drop({ dropMigrationsTable: true }).catch(() => undefined);
			await orm.close(true);
		}
	});
});

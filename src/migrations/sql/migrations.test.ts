import { MikroORM } from '@mikro-orm/core';
import { Migrator } from '@mikro-orm/migrations';
import { MySqlDriver } from '@mikro-orm/mysql';
import { PostgreSqlDriver } from '@mikro-orm/postgresql';
import { SqliteDriver } from '@mikro-orm/sqlite';
import { describe, expect, it } from 'vitest';
import { createAdminPermissionsEntity } from '../../entities/AdminPermissions';
import { Migration20250103000002CreateAdminPermissions } from './Migration20250103000002CreateAdminPermissions';

/**
 * The plugin's migrations on every SQL database it supports: up, a row written and read
 * back through the plugin's entity (the table matches it), then down. SQLite always runs;
 * set TEST_POSTGRES_URL / TEST_MYSQL_URL to run PostgreSQL and MySQL too.
 */
const migrations = [Migration20250103000002CreateAdminPermissions];

const databases = [
	{ name: 'sqlite', options: { driver: SqliteDriver, dbName: ':memory:' } },
	...(process.env.TEST_POSTGRES_URL
		? [{ name: 'postgresql', options: { driver: PostgreSqlDriver, clientUrl: process.env.TEST_POSTGRES_URL } }]
		: []),
	...(process.env.TEST_MYSQL_URL
		? [{ name: 'mysql', options: { driver: MySqlDriver, clientUrl: process.env.TEST_MYSQL_URL } }]
		: []),
];

describe.each(databases)('migrations on $name', ({ options }) => {
	// A rerun after a failed run (MySQL keeps the table), or a table an earlier updateSchema
	// made: the migration finishes instead of failing on the table that is there.
	it('runs when the table is already there', async () => {
		const Entity = createAdminPermissionsEntity('sql');
		const orm = await MikroORM.init({
			...(options as any),
			entities: [Entity],
			extensions: [Migrator],
			allowGlobalContext: true,
			migrations: {
				tableName: 'plugin_migrations_test',
				snapshot: false,
				migrationsList: migrations.map(MigrationClass => ({ name: MigrationClass.name, class: MigrationClass })),
			},
		});
		try {
			await orm.migrator.up();
			// Forget the run, keep the table
			await orm.em.getConnection().execute('delete from plugin_migrations_test');
			await orm.migrator.up();
			expect(await orm.migrator.getPending()).toHaveLength(0);
		} finally {
			await orm.schema.drop({ dropMigrationsTable: true }).catch(() => undefined);
			await orm.close(true);
		}
	});

	it('create a table the entity can use, and drop it again', async () => {
		const Entity = createAdminPermissionsEntity('sql');
		const orm = await MikroORM.init({
			...(options as any),
			entities: [Entity],
			extensions: [Migrator],
			allowGlobalContext: true,
			migrations: {
				tableName: 'plugin_migrations_test',
				snapshot: false,
				migrationsList: migrations.map(MigrationClass => ({ name: MigrationClass.name, class: MigrationClass })),
			},
		});
		try {
			await orm.migrator.up();
			const em = orm.em.fork();
			em.create(Entity as any, { role: 'editor', name: 'Editor', description: 'Edits posts', resources: [{ resource: 'posts' }], pages: [] });
			await em.flush();
			const [row] = await orm.em.fork().find(Entity as any, {});
			expect(row).toMatchObject({ role: 'editor', name: 'Editor', resources: [{ resource: 'posts' }] });
			await orm.migrator.down({ to: 0 });
			await expect(orm.em.fork().find(Entity as any, {})).rejects.toThrow();
		} finally {
			await orm.schema.drop({ dropMigrationsTable: true }).catch(() => undefined);
			await orm.close(true);
		}
	});
});

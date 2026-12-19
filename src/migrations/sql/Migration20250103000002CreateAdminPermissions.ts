import { Migration } from '@mikro-orm/migrations';
import { sqlDialect } from '@maxal_studio/kratosjs';

/**
 * Permissions plugin migration — creates the admin role permissions table
 * (MySQL/MariaDB, PostgreSQL or SQLite).
 */
export class Migration20250103000002CreateAdminPermissions extends Migration {
	async up(): Promise<void> {
		const dialect = sqlDialect(this.driver.getPlatform());
		if (dialect === 'postgresql') {
			this.addSql(`
				create table if not exists "admin_permissions" (
					"id" serial primary key,
					"role" varchar(255) not null,
					"name" varchar(255) not null,
					"description" text not null,
					"resources" jsonb null,
					"pages" jsonb null,
					"created_at" timestamptz not null,
					"updated_at" timestamptz not null,
					constraint "admin_permissions_role_unique" unique ("role")
				);
			`);
			return;
		}
		if (dialect === 'sqlite') {
			this.addSql(`
				create table if not exists \`admin_permissions\` (
					\`id\` integer not null primary key autoincrement,
					\`role\` text not null,
					\`name\` text not null,
					\`description\` text not null,
					\`resources\` json null,
					\`pages\` json null,
					\`created_at\` datetime not null,
					\`updated_at\` datetime not null
				);
			`);
			this.addSql(
				'create unique index if not exists `admin_permissions_role_unique` on `admin_permissions` (`role`);',
			);
			return;
		}
		this.addSql(`
			create table if not exists \`admin_permissions\` (
				\`id\` int unsigned not null auto_increment primary key,
				\`role\` varchar(255) not null,
				\`name\` varchar(255) not null,
				\`description\` text not null,
				\`resources\` json null,
				\`pages\` json null,
				\`created_at\` datetime not null,
				\`updated_at\` datetime not null,
				unique key \`admin_permissions_role_unique\` (\`role\`)
			) default character set utf8mb4 engine = InnoDB;
		`);
	}

	async down(): Promise<void> {
		const quote = sqlDialect(this.driver.getPlatform()) === 'postgresql' ? '"' : '`';
		this.addSql(`drop table if exists ${quote}admin_permissions${quote};`);
	}
}

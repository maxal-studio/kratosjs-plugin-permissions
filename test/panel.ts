import { EntitySchema } from '@mikro-orm/core';
import { SqliteDriver } from '@mikro-orm/sqlite';
import {
	BaseResource,
	FormBuilder,
	Panel,
	TableBuilder,
	TextColumn,
	TextInput,
	entityUsers,
	hashPassword,
} from '@maxal_studio/kratosjs';
import {
	InMemoryHttpAdapter,
	MemoryAuthStore,
	createTestClient,
	type TestClient,
} from '@maxal_studio/kratosjs/testing';
import { PermissionsPlugin, type PermissionsPluginOptions } from '../src/PermissionsPlugin';

process.env.NODE_ENV ??= 'test';

/** The app's user entity: no `role` (the plugin adds the relation). */
export function makeUserEntity() {
	return new EntitySchema<any>({
		name: 'User',
		properties: {
			id: { type: 'number', primary: true, autoincrement: true },
			email: { type: 'string' },
			password: { type: 'string', nullable: true },
			firstname: { type: 'string', nullable: true },
			lastname: { type: 'string', nullable: true },
		} as any,
	});
}

export interface TestPanel {
	panel: Panel;
	User: EntitySchema<any>;
	/** A client signed in as the user with this id. */
	as(userId: number): Promise<TestClient>;
	/** Create a role row (EntityManager, no hooks) and return its id. */
	role(slug: string, permissions?: { resources?: any; pages?: any }): Promise<number>;
	/** Create a user with a role id (or none), and a password when given, and return its id. */
	user(email: string, roleId?: number | null, password?: string): Promise<number>;
	close(): Promise<void>;
}

export interface StartOptions {
	plugin?: PermissionsPluginOptions;
	resources?: any[];
	entities?: any[];
	configure?: (panel: Panel, User: EntitySchema<any>) => void;
	/** Register the user resource before the plugin (default true). */
	userResource?: boolean;
	/**
	 * The app returns the role itself (`extendUser: u => ({ role: u.role })`, the 4.x way).
	 * Default true, so tests of other behaviour do not depend on the plugin adding it.
	 */
	appExtendsRole?: boolean;
	/** Plugins after the permissions plugin. */
	plugins?: any[];
	/** Guards (`auth({ guards })`); default: core's (a session guard `admin` on `default`). */
	guards?: Record<string, any>;
	/**
	 * `auth({ freshAuth })`. Default: `'permissions.save'` turned off, so tests of other
	 * behaviour can save as an `actingAs` client (which is never fresh).
	 */
	freshAuth?: Record<string, any>;
}

/** A panel over in-memory SQLite with session auth, the users entity and the plugin. */
export async function startPanel(options: StartOptions = {}): Promise<TestPanel> {
	const User = makeUserEntity();
	class UserResource extends BaseResource {
		static slug = 'users';
		static entity = User;
		static form() {
			return FormBuilder.make().schema([TextInput.make('email')]);
		}
		static table() {
			return TableBuilder.make().columns([TextColumn.make('email')]);
		}
	}
	const adapter = new InMemoryHttpAdapter();
	const panel = Panel.make('admin')
		.httpAdapter(adapter)
		.adminClient(false)
		.orm(
			{
				driver: SqliteDriver,
				dbName: ':memory:',
				entities: [User, ...(options.entities ?? [])],
				allowGlobalContext: true,
			},
			{ migrate: false, updateSchema: true },
		)
		.auth({
			secret: 'test-secret-that-is-long-enough-for-the-panel-0123456789',
			store: new MemoryAuthStore(),
			users: {
				default: entityUsers({
					entity: User,
					...(options.appExtendsRole === false ? {} : { extendUser: (user: any) => ({ role: user.role }) }),
				}),
			},
			...(options.guards ? { guards: options.guards } : {}),
			freshAuth: options.freshAuth ?? { require: { 'permissions.save': false } },
		} as any)
		.resources([...(options.userResource === false ? [] : [UserResource]), ...(options.resources ?? [])] as any);
	options.configure?.(panel, User);
	panel.plugins([new PermissionsPlugin(options.plugin), ...(options.plugins ?? [])]);
	await panel.start(0);

	return {
		panel,
		User,
		async as(userId) {
			return createTestClient(panel).actingAs({ id: userId });
		},
		async role(slug, permissions = {}) {
			const em = panel.getEm().fork();
			const row: any = em.create(PermissionsPlugin.getEntity() as any, {
				role: slug,
				name: slug,
				description: slug,
				resources: permissions.resources ?? {},
				pages: permissions.pages ?? {},
				createdAt: new Date(),
				updatedAt: new Date(),
			});
			await em.flush();
			return row.id;
		},
		async user(email, roleId = null, password) {
			const em = panel.getEm().fork();
			const row: any = em.create(User, {
				email,
				...(roleId ? { role: roleId } : {}),
				...(password ? { password: await hashPassword(password) } : {}),
			});
			await em.flush();
			return row.id;
		},
		close: () => panel.stop(),
	};
}

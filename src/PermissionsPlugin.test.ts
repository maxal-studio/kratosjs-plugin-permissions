import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionsPlugin, superAdminOnly } from './PermissionsPlugin';
import { setSuperAdminRoleIds } from './permissionsHelper';
import { adminPermissionsHooks } from './adminPermissionsHooks';
import { getAllRoles } from './permissionsController';

// Only super admins manage roles: a role allowed to edit roles could grant itself
// anything, or rename itself to the `admin` slug (which is a super admin).

const SUPER = { id: 1, role: 1 } as any;
// Role 2 ("editor") is granted full access to the roles resource and the Permissions page
const EDITOR = { id: 2, role: 2 } as any;
const roles: Record<string, any> = {
	'1': { id: 1, role: 'super', resources: {}, pages: {} },
	'3': {
		id: 3,
		role: 'viewer',
		resources: {
			staff: {
				access: true,
				read: true,
				fields: { name: 'readonly' },
				columns: { name: 'readonly', team: 'readonly', 'team.name': 'readonly' },
			},
		},
		pages: {},
	},
	'2': {
		id: 2,
		role: 'editor',
		resources: {
			'admin-roles': { access: true, read: true, create: true, update: true, delete: true, actions: ['edit'] },
			posts: { access: true, read: true, create: true, update: true, delete: true },
		},
		pages: { permissions: { access: true } },
	},
};

function fakePanel(resources: Map<string, any> = new Map()) {
	const hooks: Record<string, any> = {};
	const routes: any[][] = [];
	const em = { findOne: async (_entity: unknown, id: unknown) => roles[String(id)] ?? null };
	const panel: any = new Proxy(
		{
			getDriverKind: () => 'sql',
			getResources: () => resources,
			getEm: () => em,
			getBasePath: () => '/kratosjs/api',
			route: (...args: any[]) => routes.push(args),
		},
		{
			get(target: any, prop: string) {
				if (prop in target) return target[prop];
				if (prop.startsWith('register') && prop.endsWith('Hook')) return (fn: any) => (hooks[prop] = fn);
				return () => {};
			},
		},
	);
	return { panel, hooks, routes };
}

let ctx: ReturnType<typeof fakePanel>;

beforeEach(async () => {
	ctx = fakePanel();
	await new PermissionsPlugin({ superAdminRoleIds: [1] }).register(ctx.panel);
	setSuperAdminRoleIds([1]);
});

function reply() {
	const r: any = { statusCode: 200, headers: {} };
	r.status = (c: number) => ((r.statusCode = c), r);
	r.header = (name: string, value: string) => ((r.headers[name] = value), r);
	r.json = (b: unknown) => ((r.body = b), r);
	return r;
}

describe('error answers', () => {
	it('answer in the panel error shape, with a code', async () => {
		const denied = reply();
		await superAdminOnly({ authUser: EDITOR } as any, denied, vi.fn());
		expect(denied.body).toMatchObject({ code: 'forbidden', message: expect.any(String) });
	});

	it('never send a database error message to the client', async () => {
		const failing = { getEm: () => ({ find: async () => { throw new Error('ER_ACCESS_DENIED for user root@10.0.0.5'); } }) };
		const res = reply();
		const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
		await getAllRoles({ panel: failing } as any, res);
		logged.mockRestore();
		expect(res.statusCode).toBe(500);
		expect(JSON.stringify(res.body)).not.toContain('ER_ACCESS_DENIED');
		expect(res.body).toMatchObject({ code: 'internal_error' });
	});
});

describe('role management is for super admins only', () => {
	it('guards every /permissions/* route with superAdminOnly', () => {
		const paths = ctx.routes.map(args => args[1]);
		expect(paths).toEqual(['/permissions/data', '/permissions/save', '/permissions/roles', '/permissions/structure']);
		for (const args of ctx.routes) expect(args).toContain(superAdminOnly);
	});

	it('superAdminOnly answers 403 to a role granted the Permissions page, and passes a super admin', async () => {
		const next = vi.fn();
		const denied = reply();
		await superAdminOnly({ authUser: EDITOR } as any, denied, next);
		expect(denied.statusCode).toBe(403);
		expect(next).not.toHaveBeenCalled();

		await superAdminOnly({ authUser: SUPER } as any, reply(), next);
		expect(next).toHaveBeenCalledOnce();
	});

	it('denies every operation and action on admin-roles to other roles, whatever they were granted', async () => {
		const all = { canCreate: true, canEdit: true, canDelete: true, canView: true };
		const caps = ctx.hooks.registerCapabilitiesFilterHook;
		expect(await caps(all, 'admin-roles', EDITOR)).toEqual({
			canCreate: false,
			canEdit: false,
			canDelete: false,
			canView: false,
		});
		expect(await caps(all, 'posts', EDITOR)).toEqual(all);
		expect(await caps(all, 'admin-roles', SUPER)).toEqual(all);

		const action = ctx.hooks.registerActionAccessCheckHook;
		expect(await action('edit', 'admin-roles', EDITOR)).toBe(false);
		expect(await action('edit', 'admin-roles', SUPER)).toBe(true);
	});

	it('hides the Permissions page and the roles resource from other roles', async () => {
		const page = ctx.hooks.registerPageAccessCheckHook;
		expect(await page('permissions', EDITOR)).toBe(false);
		expect(await page('permissions', SUPER)).toBe(true);

		const metadata = ctx.hooks.registerMetadataFilterHook;
		const result = await metadata(
			{ resources: [{ slug: 'admin-roles' }, { slug: 'posts' }], pages: [{ slug: 'permissions' }] },
			EDITOR,
		);
		expect(result.resources.map((r: any) => r.slug)).toEqual(['posts']);
		expect(result.pages).toEqual([]);
	});
});

describe('role hooks', () => {
	it('do not log the submitted data', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		await adminPermissionsHooks.beforeUpdate![0]({ input: { data: [{ name: 'Content Editors' }] } } as any);
		expect(log).not.toHaveBeenCalled();
		log.mockRestore();
	});
});

describe('only super admins assign roles', () => {
	const userEntity = {};
	const stored: Record<string, any> = {
		u7: { id: 'u7', role: { id: 2 } },
		root: { id: 'root', role: { id: 1 } },
	};
	const userEm = {
		getMetadata: () => ({ find: () => ({ primaryKeys: ['id'], properties: { id: { type: 'string' } } }) }),
		findOne: async (_e: unknown, where: any) => stored[where.id] ?? null,
	};
	const ctx = (operation: string, data: any, user: any, ids?: string[]) =>
		({ operation, input: { data: [data], ids }, user, adapter: { getEm: () => userEm } }) as any;
	let guard: (c: any) => Promise<void>;

	beforeEach(async () => {
		const { roleAssignmentHooks } = await import('./PermissionsPlugin');
		guard = roleAssignmentHooks(userEntity).beforeUpdate[0];
	});

	it('refuses a role change, or a new user with a role, by a role that may edit users', async () => {
		await expect(guard(ctx('update', { role: 1 }, EDITOR, ['u7']))).rejects.toMatchObject({ status: 403 });
		await expect(guard(ctx('update', { role: null }, EDITOR, ['u7']))).rejects.toMatchObject({ status: 403 });
		await expect(guard(ctx('create', { email: 'x@y.z', role: 1 }, EDITOR))).rejects.toMatchObject({ status: 403 });
	});

	it('lets an unchanged role, a form without role, and super admins through', async () => {
		await expect(guard(ctx('update', { name: 'Ann', role: 2 }, EDITOR, ['u7']))).resolves.toBeUndefined();
		await expect(guard(ctx('update', { name: 'Ann', role: { id: '2' } }, EDITOR, ['u7']))).resolves.toBeUndefined();
		await expect(guard(ctx('update', { name: 'Ann' }, EDITOR, ['u7']))).resolves.toBeUndefined();
		await expect(guard(ctx('create', { email: 'x@y.z', role: null }, EDITOR))).resolves.toBeUndefined();
		await expect(guard(ctx('update', { role: 1 }, SUPER, ['u7']))).resolves.toBeUndefined();
	});

	it("refuses to update or delete a super admin's account, unless a super admin does it", async () => {
		const { roleAssignmentHooks } = await import('./PermissionsPlugin');
		const del = roleAssignmentHooks(userEntity).beforeDelete[0];
		await expect(guard(ctx('update', { password: 'mine-now' }, EDITOR, ['root']))).rejects.toMatchObject({
			status: 403,
		});
		await expect(guard(ctx('update', { email: 'me@evil.test' }, EDITOR, ['root']))).rejects.toMatchObject({
			status: 403,
		});
		await expect(del({ operation: 'delete', input: { ids: ['root'] }, user: EDITOR, adapter: { getEm: () => userEm } })).rejects.toMatchObject({ status: 403 });
		await expect(del({ operation: 'delete', input: { ids: ['u7'] }, user: EDITOR, adapter: { getEm: () => userEm } })).resolves.toBeUndefined();
		await expect(guard(ctx('update', { password: 'new' }, SUPER, ['root']))).resolves.toBeUndefined();
		await expect(del({ operation: 'delete', input: { ids: ['root'] }, user: SUPER, adapter: { getEm: () => userEm } })).resolves.toBeUndefined();
	});

	it('is registered on the user resource by register()', async () => {
		class UserResource {
			static entity = { name: 'User', addProperty: () => {} };
			static getSlug = () => 'users';
		}
		const hooks: any[] = [];
		const panel = fakePanel();
		const p = new Proxy(panel.panel, {
			get: (t: any, prop: string) =>
				prop === 'getResources'
					? () => new Map([['users', { resourceClass: UserResource }]])
					: prop === 'registerResourceHooks'
						? (rc: unknown, h: any) => hooks.push([rc, h])
						: t[prop],
		});
		await new PermissionsPlugin().register(p);
		expect(
			hooks.some(([rc, h]) => rc === UserResource && h.beforeUpdate && h.beforeCreate && h.beforeDelete),
		).toBe(true);
	});

	it('also guards user resources registered after the plugin (by a later plugin), once each', async () => {
		const User = { name: 'User', addProperty: () => {} };
		class UserResource {
			static entity = User;
			static getSlug = () => 'users';
		}
		class StaffAccountResource {
			static entity = User;
			static getSlug = () => 'staff-accounts';
		}
		const resources = new Map<string, any>([['users', { resourceClass: UserResource }]]);
		const hooks: any[] = [];
		const panel = fakePanel();
		const p = new Proxy(panel.panel, {
			get: (t: any, prop: string) =>
				prop === 'getResources'
					? () => resources
					: prop === 'registerResourceHooks'
						? (rc: unknown, h: any) => hooks.push([rc, h])
						: t[prop],
		});
		const plugin = new PermissionsPlugin();
		await plugin.register(p);
		// A plugin registered after this one adds a second resource on the user entity
		resources.set('staff-accounts', { resourceClass: StaffAccountResource });
		await plugin.boot?.({} as any, p);

		const guarded = (rc: unknown) => hooks.filter(([r, h]) => r === rc && h.beforeCreate && h.beforeUpdate && h.beforeDelete);
		expect(guarded(StaffAccountResource)).toHaveLength(1);
		expect(guarded(UserResource)).toHaveLength(1);
	});
});

describe('record values follow column permissions', () => {
	// `salary` and `team.budget` are table columns only (not form fields), hidden for role 3
	const StaffResource = {
		getSlug: () => 'staff',
		form: () => ({ toJSON: () => ({ components: [{ type: 'text', name: 'name' }] }) }),
		table: () => ({
			toJSON: () => ({
				columns: [{ name: 'name' }, { name: 'salary' }, { name: 'team.name' }, { name: 'team.budget' }],
				populate: ['team'],
			}),
		}),
	};
	const row = () => ({ id: 7, name: 'Ada', salary: 90000, team: { id: 3, name: 'Core', budget: 1e6 }, computed: 'x' });

	it('removes hidden table-only and dotted columns from lists and single records', async () => {
		const local = fakePanel(new Map([['staff', { resourceClass: StaffResource }]]));
		await new PermissionsPlugin({ superAdminRoleIds: [1] }).register(local.panel);
		const filter = local.hooks.registerDataFilterHook;
		const viewer = { id: 5, role: 3 } as any;

		for (const operation of ['list', 'findById']) {
			const [record] = await filter([row()], 'staff', operation, viewer);
			expect(record).toEqual({ id: 7, name: 'Ada', team: { id: 3, name: 'Core' }, computed: 'x' });
		}

		const [all] = await filter([row()], 'staff', 'list', SUPER);
		expect(all.salary).toBe(90000);
	});
});

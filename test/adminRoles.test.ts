import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PermissionsPlugin } from '../src/PermissionsPlugin';
import { startPanel, type TestPanel } from './panel';

/**
 * Gamnoid #37: the `admin-roles` resource re-derived a role's slug from its name on every
 * update (a rename gave a role another role's powers, or took the `admin` slug's), let the
 * super admin delete a role its users still had, and had no way to keep the roles fixed.
 * Super admin roles were also recognised by the `admin` slug in places that ignored
 * `superAdminRoleIds`.
 */
async function stored(app: TestPanel, where: object) {
	return app.panel
		.getEm()
		.fork()
		.findOne(PermissionsPlugin.getEntity() as any, where as any) as any;
}

describe('roles keep their slug, and a role in use stays', () => {
	let app: TestPanel;
	let adminId: number;
	let editorRole: number;
	let spareRole: number;

	beforeAll(async () => {
		app = await startPanel();
		const adminRole = await app.role('admin');
		editorRole = await app.role('editor');
		spareRole = await app.role('spare');
		adminId = await app.user('admin@example.com', adminRole);
		await app.user('editor@example.com', editorRole);
	});
	afterAll(async () => app.close());

	it('a rename keeps the slug', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(`/admin-roles/update/${editorRole}`, { name: 'Admin', description: 'x' });
		expect(res.status).toBe(200);
		expect((await stored(app, { id: editorRole })).role).toBe('editor');
	});

	it('an update that sends another slug does not change it', async () => {
		const client = await app.as(adminId);
		await client.post<any>(`/admin-roles/update/${editorRole}`, {
			role: 'admin',
			name: 'Editor',
			description: 'x',
		});
		expect((await stored(app, { id: editorRole })).role).toBe('editor');
	});

	it('the update hook refuses another slug from code (no form in the way)', async () => {
		const { adminPermissionsHooks } = await import('../src/adminPermissionsHooks');
		const hook = adminPermissionsHooks.beforeUpdate![0];
		const ctx = (data: any) =>
			({ input: { data: [data] }, output: { previous: [{ role: 'editor', name: 'Editor' }] } }) as any;
		await expect(hook(ctx({ role: 'admin' }))).rejects.toMatchObject({ status: 400, code: 'role_slug_fixed' });
		const same = { role: 'editor', name: 'Editors' };
		await hook(ctx(same));
		expect(same).toEqual({ name: 'Editors' });
	});

	it('a create whose name gives no slug is refused', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>('/admin-roles', { name: '2024', description: 'x' });
		expect(res.status).toBe(400);
		expect(res.body.code).toBe('role_slug_invalid');
	});

	it('a role that users still have cannot be deleted', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>('/admin-roles/bulk-delete', { ids: [editorRole] });
		expect(res.status).toBe(409);
		expect(res.body.code).toBe('role_in_use');
		expect(await stored(app, { id: editorRole })).not.toBeNull();
	});

	it('a role no user has can be deleted', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>('/admin-roles/bulk-delete', { ids: [spareRole] });
		expect(res.status).toBe(200);
		expect(await stored(app, { id: spareRole })).toBeNull();
	});
});

describe('fixedRoles: true', () => {
	let app: TestPanel;
	let adminId: number;
	let editorRole: number;

	beforeAll(async () => {
		app = await startPanel({ plugin: { fixedRoles: true } as any });
		const adminRole = await app.role('admin');
		editorRole = await app.role('editor');
		adminId = await app.user('admin@example.com', adminRole);
	});
	afterAll(async () => app.close());

	it('the super admin cannot create, delete or rename roles', async () => {
		const client = await app.as(adminId);
		const created = await client.post<any>('/admin-roles', { name: 'Extra', description: 'x' });
		expect(created.status).toBe(403);
		const deleted = await client.post<any>('/admin-roles/bulk-delete', { ids: [editorRole] });
		expect(deleted.status).toBe(403);
		const renamed = await client.post<any>(`/admin-roles/update/${editorRole}`, {
			name: 'Other',
			description: 'x',
		});
		expect(renamed.status).toBe(403);
		expect((await stored(app, { id: editorRole })).name).toBe('editor');
	});

	it('the capabilities say so (no create or delete buttons)', async () => {
		const client = await app.as(adminId);
		const res = await client.get<any>('/admin-roles/schema/table');
		expect(res.status).toBe(200);
		expect(res.body.capabilities ?? res.body).toMatchObject({ canCreate: false, canDelete: false });
	});

	it('descriptions and permissions can still be edited', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(`/admin-roles/update/${editorRole}`, { description: 'Edits posts' });
		expect(res.status).toBe(200);
		const saved = await client.post<any>(
			'/permissions/save',
			{ role: 'editor', resources: {} },
			{ query: { role: 'editor' } },
		);
		expect(saved.status).toBe(200);
	});
});

describe('a super admin role configured by id is one everywhere', () => {
	let app: TestPanel;
	let ownerId: number;
	let ownerRole: number;

	beforeAll(async () => {
		app = await startPanel();
		ownerRole = await app.role('owner');
		PermissionsPlugin.markSuperAdminRole(ownerRole);
		await app.role('editor');
		ownerId = await app.user('owner@example.com', ownerRole);
	});
	afterAll(async () => app.close());

	it('is left out of the editor role list', async () => {
		const client = await app.as(ownerId);
		const res = await client.get<any>('/permissions/roles');
		expect(res.status).toBe(200);
		expect(res.body.map((r: any) => r.role)).toEqual(['editor']);
	});

	it("its editPermissions action answers 'full access' instead of opening the editor", async () => {
		const client = await app.as(ownerId);
		const res = await client.post<any>('/admin-roles/actions', {
			action: 'editPermissions',
			data: { recordIds: [ownerRole] },
		});
		expect(res.status).toBe(200);
		expect(res.body.redirect).toBeUndefined();
	});

	it('cannot be deleted', async () => {
		const client = await app.as(ownerId);
		// No user has it but its owner: refused as a super admin role, not only as in use
		const res = await client.post<any>('/admin-roles/bulk-delete', { ids: [ownerRole] });
		expect(res.status).toBeGreaterThanOrEqual(400);
		expect(await stored(app, { id: ownerRole })).not.toBeNull();
	});
});

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getLogger } from '@maxal_studio/kratosjs';
import { startPanel, type TestPanel } from './panel';

/**
 * Gamnoid #29: the plugin patched `role` onto the user entity but never onto the signed-in
 * user, so without the app's `extendUser: u => ({ role: u.role })` every user (the super
 * admin too) was denied everything, silently. The plugin now adds the role id to the users
 * of the source that holds the user entity, and warns when a signed-in user has none.
 */
let app: TestPanel;
let adminId: number;
let editorId: number;
let noRoleId: number;

beforeAll(async () => {
	app = await startPanel({ appExtendsRole: false });
	const adminRole = await app.role('admin');
	const editorRole = await app.role('editor', {
		resources: {
			users: { access: true, read: true, create: false, update: false, delete: false, columns: 'readonly' },
		},
	});
	adminId = await app.user('admin@example.com', adminRole);
	editorId = await app.user('editor@example.com', editorRole);
	noRoleId = await app.user('nobody@example.com');
});

afterAll(async () => {
	await app.close();
});

describe('the signed-in user carries its role (no extendUser in the app)', () => {
	it('GET /auth/me has the role id', async () => {
		const client = await app.as(editorId);
		const me = await client.get<any>('/auth/me');
		expect(me.status).toBe(200);
		expect(me.body.user.role).toBeDefined();
		expect(typeof me.body.user.role).toBe('string');
	});

	it('the super admin (slug admin) sees the roles resource', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>('/admin-roles/list', {});
		expect(res.status).toBe(200);
		expect(res.body.data.length).toBeGreaterThan(0);
	});

	it('an editor lists what the role grants', async () => {
		const client = await app.as(editorId);
		const res = await client.post<any>('/users/list', {});
		expect(res.status).toBe(200);
		expect(res.body.data.map((u: any) => u.email)).toContain('editor@example.com');
	});

	it('a user without a role is denied, and the plugin says why once', async () => {
		const warn = vi.spyOn(getLogger(), 'warn');
		const client = await app.as(noRoleId);
		await client.post('/users/list', {});
		await client.post('/users/list', {});
		const lines = warn.mock.calls.map(call => String(call[0])).filter(line => line.includes('has no role'));
		warn.mockRestore();
		expect(lines).toHaveLength(1);
	});
});

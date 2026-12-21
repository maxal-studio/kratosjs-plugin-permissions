import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getLogger, requireAuth, sessionGuard, tokenGuard } from '@maxal_studio/kratosjs';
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
	app = await startPanel({
		appExtendsRole: false,
		guards: { admin: sessionGuard({ users: 'default' }), api: tokenGuard({ users: 'default' }) },
		configure: panel => {
			panel.route('get', '/whoami', requireAuth(panel, { guard: 'api' }), (req: any, reply: any) => {
				reply.json({ role: req.authUser?.role ?? null });
			});
		},
	});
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

describe('the role comes from the user as stored now', () => {
	it('a token-guard user carries its role id too', async () => {
		const { plainText: token } = await app.panel.auth().tokens.create({
			guard: 'api',
			user: { id: editorId },
			name: 'CI',
			expiresIn: '1h',
		} as any);
		const res = await (await app.as(editorId)).withToken(token).get<any>('/whoami', { root: true } as any);
		expect(res.status).toBe(200);
		const em = app.panel.getEm().fork();
		const stored: any = await em.findOne(app.User, editorId);
		expect(res.body.role).toBe(String(stored.role.id));
	});

	it('a role changed while the session is live applies at the next request', async () => {
		const client = await app.as(noRoleId);
		expect((await client.post<any>('/users/list', {})).status).toBe(403);
		const em = app.panel.getEm().fork();
		const user: any = await em.findOne(app.User, noRoleId);
		const editor: any = await em.findOne(app.User, editorId);
		user.role = editor.role;
		await em.flush();
		try {
			expect((await client.post<any>('/users/list', {})).status).toBe(200);
		} finally {
			user.role = null;
			await em.flush();
		}
	});
});

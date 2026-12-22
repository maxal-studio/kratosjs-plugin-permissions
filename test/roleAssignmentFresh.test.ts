import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BaseResource, FormBuilder, SelectInput, TableBuilder, TextColumn, TextInput } from '@maxal_studio/kratosjs';
import { startPanel, type TestPanel } from './panel';

/**
 * The editor's save needs fresh auth (core's 'permissions.save'), but giving a user a role
 * changes what they may do as much: a stale super admin session must not be able to make an
 * account a super admin through the user resource (the README's role select) either.
 */
async function rolePanel(freshAuth: Record<string, any> = {}, plugin: Record<string, any> = {}) {
	return startPanel({
		freshAuth,
		plugin,
		userResource: false,
		configure: (panel, User) => {
			class UserResource extends BaseResource {
				static slug = 'users';
				static entity = User;
				static form() {
					return FormBuilder.make().schema([
						TextInput.make('email'),
						SelectInput.make('role').label('Role').relationship('role', 'name', 'admin-roles'),
					]);
				}
				static table() {
					return TableBuilder.make().columns([TextColumn.make('email')]);
				}
			}
			panel.resources([UserResource] as any);
		},
	});
}

async function roleOf(app: TestPanel, id: number) {
	const em = app.panel.getEm().fork();
	const row: any = await em.findOne(app.User as any, { id } as any, { populate: ['role'] as any });
	return row?.role?.id ?? null;
}

describe('assigning roles needs fresh auth (permissions.save)', () => {
	let app: TestPanel;
	let adminRole: number;
	let editorRole: number;
	let adminId: number;
	let editorId: number;

	beforeAll(async () => {
		app = await rolePanel();
		adminRole = await app.role('admin');
		editorRole = await app.role('editor');
		adminId = await app.user('admin@example.com', adminRole, 'admin-password-1');
		editorId = await app.user('editor@example.com', editorRole);
	});
	afterAll(() => app.close());

	it('a stale super admin session cannot change a role, or create a user with one', async () => {
		const stale = await app.as(adminId);
		const promote = await stale.post<any>(`/users/update/${editorId}`, { email: 'editor@example.com', role: adminRole });
		expect(promote.status).toBe(403);
		expect(promote.body.code).toBe('fresh_auth_required');
		expect(await roleOf(app, editorId)).toBe(editorRole);
		const created = await stale.post<any>('/users', { email: 'new@example.com', role: adminRole });
		expect(created.status).toBe(403);
		expect(created.body.code).toBe('fresh_auth_required');
	});

	it('other edits of a user, and the role resent unchanged, need no confirmation', async () => {
		const stale = await app.as(adminId);
		const res = await stale.post<any>(`/users/update/${editorId}`, { email: 'editor2@example.com', role: editorRole });
		expect(res.status).toBe(200);
		expect((await stale.post<any>('/users', { email: 'plain@example.com' })).status).toBeLessThan(300);
	});

	it('after /auth/confirm the change goes through', async () => {
		const client = await app.as(adminId);
		await client.post('/auth/confirm', { method: 'password', payload: { password: 'admin-password-1' } });
		const promote = await client.post<any>(`/users/update/${editorId}`, { email: 'editor2@example.com', role: adminRole });
		expect(promote.status).toBe(200);
		expect(await roleOf(app, editorId)).toBe(adminRole);
	});
});

describe("the app's settings apply", () => {
	it("auth({ freshAuth: { require: { 'permissions.save': false } } }) and requireFreshAuth: false turn it off", async () => {
		for (const [freshAuth, plugin] of [
			[{ require: { 'permissions.save': false } }, {}],
			[{}, { requireFreshAuth: false }],
		] as const) {
			const app = await rolePanel(freshAuth as any, plugin as any);
			try {
				const adminRole = await app.role('admin');
				const editorRole = await app.role('editor');
				const adminId = await app.user('a@example.com', adminRole);
				const editorId = await app.user('e@example.com', editorRole);
				const res = await (await app.as(adminId)).post<any>(`/users/update/${editorId}`, { role: adminRole });
				expect(res.status).toBe(200);
				expect(await roleOf(app, editorId)).toBe(adminRole);
			} finally {
				await app.close();
			}
		}
	});
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ForbiddenError } from '@maxal_studio/kratosjs';
import { AdminPermissionsResource } from '../src/AdminPermissionsResource';
import { PermissionsPlugin } from '../src/PermissionsPlugin';
import { startPanel, type TestPanel } from './panel';

/**
 * Gamnoid #36: the Permissions editor saved with `em.assign` + `flush`, so the `admin-roles`
 * resource's hooks (an app's step-up, audit, "end that role's sessions") never ran; it
 * trusted the body's role, made a new role for an unknown one, and put the role into a
 * redirect unencoded. The save now goes through the resource's update.
 */
let app: TestPanel;
let adminId: number;
const seen: { before: any[]; after: any[]; refuse: boolean } = { before: [], after: [], refuse: false };

const grant = { posts: { access: true, read: true, create: false, update: false, delete: false, columns: 'readonly' } };

beforeAll(async () => {
	app = await startPanel({
		configure: panel => {
			panel.registerResourceHooks(AdminPermissionsResource as any, {
				beforeUpdate: [
					async ctx => {
						seen.before.push({ data: ctx.input.data?.[0], user: ctx.user?.id });
						if (seen.refuse) throw new ForbiddenError('Confirm first', { code: 'step_up' });
					},
				],
				afterUpdate: [async ctx => void seen.after.push(ctx.output.records[0])],
			});
		},
	});
	const adminRole = await app.role('admin');
	await app.role('editor');
	await app.role('ops&x=1');
	adminId = await app.user('admin@example.com', adminRole);
});

afterAll(async () => {
	await app.close();
});

beforeEach(() => {
	seen.before.length = 0;
	seen.after.length = 0;
	seen.refuse = false;
});

async function stored(slug: string) {
	return app.panel
		.getEm()
		.fork()
		.findOne(PermissionsPlugin.getEntity() as any, { role: slug } as any) as any;
}

describe('the editor save goes through the admin-roles resource', () => {
	it("runs the resource's update hooks, with the permissions in the data", async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'editor', resources: grant, pages: {} },
			{ query: { role: 'editor' } },
		);
		expect(res.status).toBe(200);
		expect(seen.before).toHaveLength(1);
		expect(seen.before[0].data.resources).toEqual(grant);
		expect(String(seen.before[0].user)).toBe(String(adminId));
		expect(seen.after).toHaveLength(1);
		expect((await stored('editor')).resources).toEqual(grant);
	});

	it('a hook that refuses the update refuses the save', async () => {
		seen.refuse = true;
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'editor', resources: {}, pages: {} },
			{ query: { role: 'editor' } },
		);
		expect(res.status).toBe(403);
		expect(res.body.code).toBe('step_up');
		expect((await stored('editor')).resources).toEqual(grant);
	});

	it('refuses an unknown role instead of creating it', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'ghost', resources: {} },
			{ query: { role: 'ghost' } },
		);
		expect(res.status).toBe(404);
		expect(res.body.code).toBe('role_not_found');
		expect(await stored('ghost')).toBeNull();
	});

	it('refuses a body role other than the one in the query', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'admin', resources: {} },
			{ query: { role: 'editor' } },
		);
		expect(res.status).toBe(400);
		expect(res.body.code).toBe('role_mismatch');
	});

	it("refuses to save a super admin role's permissions (it has every permission)", async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'admin', resources: {} },
			{ query: { role: 'admin' } },
		);
		expect(res.status).toBe(400);
		expect(res.body.code).toBe('super_admin_role');
	});

	it("needs the session's CSRF token (the editor sends it through authenticatedFetch)", async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>(
			'/permissions/save',
			{ role: 'editor', resources: {} },
			{ query: { role: 'editor' }, csrf: false },
		);
		expect(res.status).toBe(419);
		expect(seen.before).toHaveLength(0);
	});

	it('encodes the role in the redirect to the editor', async () => {
		const client = await app.as(adminId);
		const res = await client.post<any>('/permissions/save', { role: 'ops&x=1' });
		expect(JSON.stringify(res.body)).toContain('/page/permissions?role=ops%26x%3D1');
	});

	it("encodes the role in the editPermissions action's redirect", async () => {
		const client = await app.as(adminId);
		const row = await stored('ops&x=1');
		const res = await client.post<any>('/admin-roles/actions', {
			action: 'editPermissions',
			data: { recordIds: [row.id] },
		});
		expect(res.status).toBe(200);
		expect(res.body.redirect).toBe('/page/permissions?role=ops%26x%3D1');
	});
});

describe('fresh auth for the save', () => {
	// TODO(G2): when core exports requireFreshAuth, the option guards the save route; this
	// test then checks the 403 fresh_auth_required instead.
	it('refuses to start when requireFreshAuth is asked for and core has none', async () => {
		const core: any = await import('@maxal_studio/kratosjs');
		if (typeof core.requireFreshAuth === 'function') return;
		await expect(startPanel({ plugin: { requireFreshAuth: true } as any })).rejects.toThrow(/requireFreshAuth/);
	});
});

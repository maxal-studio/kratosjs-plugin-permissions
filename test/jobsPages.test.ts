import { describe, expect, it } from 'vitest';
import { startPanel } from './panel';

/** Core's jobs pages (core 5.2 or later) with this plugin: viewing them grants none of their actions. */
const view = {
	access: true,
	read: true,
	create: false,
	update: false,
	delete: false,
	columns: 'readonly',
	fields: 'readonly',
};
const JOB = '01J0000000000000000000000A';

async function start(configure: (panel: any) => void = () => undefined) {
	const app = await startPanel({
		configure: (panel: any) => {
			panel.jobs({ jobs: [] });
			configure(panel);
		},
	});
	const signedIn = async (name: string, resources: any) =>
		app.as(await app.user(`${name}@example.com`, await app.role(name, { resources })));
	const viewer = await signedIn('viewer', { 'kratos-jobs': { ...view, actions: {} } });
	const operator = await signedIn('operator', { 'kratos-jobs': { ...view, actions: { cancel: true } } });
	const nobody = await signedIn('nobody', {});
	const jobs = (app.panel as any).getJobs();
	const now = Date.now();
	await jobs.store().enqueue(
		{
			id: JOB,
			name: 'mail',
			queue: 'default',
			data: null,
			priority: 0,
			maxAttempts: 1,
			runAt: new Date(now + 60_000),
			createdAt: new Date(now),
			uniqueKey: null,
			uniqueUntil: null,
			uniqueWhile: null,
			locale: null,
			schedule: null,
			giveUpAt: null,
		},
		now,
	);
	const cancel = async (client: any) =>
		(await client.post('/kratos-jobs/actions', { action: 'cancel', data: { recordIds: [JOB] } })).status;
	const actions = async (client: any) =>
		(await client.get('/kratos-jobs/schema/table')).body.schema.actions.map((a: any) => a.name);
	const state = async () => (await jobs.get(JOB)).state;
	return { app, viewer, operator, nobody, cancel, actions, state };
}

describe('the jobs pages', () => {
	it('a role that only views sees the list, no action, and may run none', async () => {
		const { app, viewer, operator, nobody, cancel, actions, state } = await start();
		expect((await nobody.post('/kratos-jobs/list', {})).status).toBe(403);
		expect((await viewer.post('/kratos-jobs/list', {})).status).toBe(200);
		expect(await actions(viewer)).toEqual([]);
		expect(await cancel(viewer)).toBe(403);
		expect(await state()).toBe('queued');
		expect(await actions(operator)).toEqual(['cancel']);
		expect(await cancel(operator)).toBe(200);
		expect(await state()).toBe('cancelled');
		await app.close();
	});
});

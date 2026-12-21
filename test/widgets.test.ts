import { EntitySchema } from '@mikro-orm/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BaseResource, FormBuilder, StatsWidget, TableBuilder, TextColumn, TextInput } from '@maxal_studio/kratosjs';
import { startPanel, type TestPanel } from './panel';

/**
 * Gamnoid #41: a role allowed to read a resource got `200 { widgets: {} }` from
 * `POST /:slug/widgets` unless its grant named each widget: nothing logged, an empty widget
 * area. A widget the role may not see now answers 403 `widget_denied`.
 */
const Post = new EntitySchema<any>({
	name: 'Post',
	properties: { id: { type: 'number', primary: true, autoincrement: true }, title: { type: 'string' } } as any,
});

class PostResource extends BaseResource {
	static slug = 'posts';
	static entity = Post;
	static form() {
		return FormBuilder.make().schema([TextInput.make('title')]);
	}
	static table() {
		return TableBuilder.make().columns([TextColumn.make('title')]);
	}
	static widgets() {
		return [StatsWidget.make('total').render(async () => 1), StatsWidget.make('drafts').render(async () => 2)];
	}
}

let app: TestPanel;
let noneId: number;
let someId: number;

const base = { access: true, read: true, create: false, update: false, delete: false, columns: 'readonly' };

beforeAll(async () => {
	app = await startPanel({ resources: [PostResource], entities: [Post] });
	noneId = await app.user('none@example.com', await app.role('none', { resources: { posts: base } }));
	someId = await app.user(
		'some@example.com',
		await app.role('some', { resources: { posts: { ...base, widgets: ['total'] } } }),
	);
});
afterAll(async () => app.close());

describe('widgets the role may not see', () => {
	it('a role granted none of the widgets gets 403 widget_denied', async () => {
		const client = await app.as(noneId);
		const res = await client.post<any>('/posts/widgets', {});
		expect(res.status).toBe(403);
		expect(res.body.code).toBe('widget_denied');
	});

	it('asking for a widget by name that the role may not see is a 403', async () => {
		const client = await app.as(someId);
		const res = await client.post<any>('/posts/widgets', { names: ['drafts'] });
		expect(res.status).toBe(403);
		expect(res.body.code).toBe('widget_denied');
	});

	it('the widgets the role may see answer as before', async () => {
		const client = await app.as(someId);
		const res = await client.post<any>('/posts/widgets', {});
		expect(res.status).toBe(200);
		expect(res.body.widgets).toEqual({ total: 1 });
	});

	it('the list itself is not refused', async () => {
		const client = await app.as(noneId);
		const res = await client.post<any>('/posts/list', {});
		expect(res.status).toBe(200);
	});
});

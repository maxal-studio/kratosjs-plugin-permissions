import { EntitySchema } from '@mikro-orm/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	Action,
	BaseResource,
	BulkAction,
	FormBlock,
	FormBuilder,
	Page,
	TableBlock,
	TableBuilder,
	TextColumn,
	TextInput,
} from '@maxal_studio/kratosjs';
import { filterPageBlocks, filterRecords } from '../src/permissionsHelper';
import { getPanelStructureData } from '../src/structureHelper';
import { startPanel, type TestPanel } from './panel';

/**
 * Core 5.0 checks the records of a row action as `'action'` and exported rows as `'export'`
 * (Gamnoid #31, #12). The plugin grants actions by name and exports with the resource's own
 * `export` grant; export actions (`exportsTo(format)`, such as the CSV plugin's) follow that
 * grant, not their names. Page blocks are keyed the same way by the filter and the editor.
 */
const Order = new EntitySchema<any>({
	name: 'Order',
	properties: { id: { type: 'number', primary: true, autoincrement: true }, title: { type: 'string' } } as any,
});

class OrderResource extends BaseResource {
	static slug = 'orders';
	static entity = Order;
	static form() {
		return FormBuilder.make().schema([TextInput.make('title')]);
	}
	static table() {
		return TableBuilder.make()
			.columns([TextColumn.make('title')])
			.actions([Action.make('refund')])
			.headerActions([Action.make('exportCsv').exportsTo('csv')])
			.bulkActions([BulkAction.make('exportCsvSelected').exportsTo('csv')]);
	}
	static actions() {
		return { refund: async () => ({ success: true }) };
	}
}

/** A table without export actions: the plain export (no action name) runs as 'export'. */
const Note = new EntitySchema<any>({
	name: 'Note',
	properties: { id: { type: 'number', primary: true, autoincrement: true }, title: { type: 'string' } } as any,
});

class NoteResource extends BaseResource {
	static slug = 'notes';
	static entity = Note;
	static form() {
		return FormBuilder.make().schema([TextInput.make('title')]);
	}
	static table() {
		return TableBuilder.make().columns([TextColumn.make('title')]);
	}
}

class ReportsPage extends Page {
	static slug = 'reports';
	static label = 'Reports';
	static async blocks() {
		return [TableBlock.forResource('orders'), FormBlock.make(FormBuilder.make().schema([TextInput.make('q')]))];
	}
}

const read = {
	access: true,
	read: true,
	create: false,
	update: false,
	delete: false,
	columns: 'readonly',
	fields: 'readonly',
};

let app: TestPanel;
let orderId: number;
const users: Record<string, number> = {};
const roles: Record<string, number> = {};

beforeAll(async () => {
	app = await startPanel({
		resources: [OrderResource, NoteResource],
		entities: [Order, Note],
		configure: panel => {
			panel.pages([ReportsPage]);
			panel.registerExporter('csv', rows => ({
				content: `${rows.length}`,
				contentType: 'text/csv',
				filename: 'o.csv',
			}));
		},
	});
	const grants: Record<string, any> = {
		reader: { orders: read },
		refunder: { orders: { ...read, actions: ['refund'] } },
		exporter: { orders: { ...read, export: true }, notes: { ...read, export: true } },
		namedExport: {
			orders: { ...read, actions: ['export', 'exportCsv', 'exportCsvSelected'] },
			notes: { ...read, actions: ['export'] },
		},
	};
	for (const [slug, resources] of Object.entries(grants)) {
		roles[slug] = await app.role(slug, { resources });
		users[slug] = await app.user(`${slug}@example.com`, roles[slug]);
	}
	const em = app.panel.getEm().fork();
	const order: any = em.create(Order, { title: 'One' });
	await em.flush();
	orderId = order.id;
});
afterAll(async () => app.close());

describe("'action' records", () => {
	it('a role granted the action runs it without update', async () => {
		const client = await app.as(users.refunder);
		const res = await client.post<any>('/orders/actions', { action: 'refund', data: { recordIds: [orderId] } });
		expect(res.status).toBe(200);
	});

	it("the data filter refuses 'action' records for an action the role was not granted", async () => {
		const user = { id: String(users.refunder), role: String(roles.refunder) } as any;
		const rows = [{ id: orderId, title: 'One' }];
		expect(await filterRecords(rows, 'orders', 'action', user, app.panel, { action: 'refund' })).toHaveLength(1);
		expect(await filterRecords(rows, 'orders', 'action', user, app.panel, { action: 'void' })).toEqual([]);
		expect(await filterRecords(rows, 'orders', 'action', user, app.panel)).toEqual([]);
	});
});

describe("'export' needs the resource's export grant", () => {
	it('export: true exports, through the plain export and the export actions', async () => {
		const client = await app.as(users.exporter);
		// The plain export of a table without export actions runs as 'export'
		expect((await client.post<any>('/notes/export', { format: 'csv' })).status).toBe(200);
		// A table with export actions for the format needs the action's name (core 5.0: a plain
		// export would skip their conditions and fresh auth): a malformed request, whatever the grant
		const plain = await client.post<any>('/orders/export', { format: 'csv' });
		expect(plain.status).toBe(400);
		expect(plain.body.code).toBe('export_action_required');
		expect((await client.post<any>('/orders/export', { format: 'csv', action: 'exportCsv' })).status).toBe(200);
		const selected = await client.post<any>('/orders/export', {
			format: 'csv',
			action: 'exportCsvSelected',
			recordIds: [orderId],
		});
		expect(selected.status).toBe(200);
	});

	it('naming the export actions without export: true does not export', async () => {
		const client = await app.as(users.namedExport);
		// 'export' named in actions is no grant: the plain export of a table without export actions
		expect((await client.post<any>('/notes/export', { format: 'csv' })).status).toBe(403);
		expect((await client.post<any>('/orders/export', { format: 'csv', action: 'exportCsv' })).status).toBe(403);
		expect(
			(await client.post<any>('/orders/export', { format: 'csv', action: 'exportCsvSelected', recordIds: [orderId] }))
				.status,
		).toBe(403);
		// Without an action name the request is refused before any grant is looked at
		expect((await client.post<any>('/orders/export', { format: 'csv' })).status).toBe(400);
	});

	it("the data filter refuses 'export' rows without the grant", async () => {
		const rows = [{ id: orderId, title: 'One' }];
		const reader = { id: String(users.reader), role: String(roles.reader) } as any;
		const exporter = { id: String(users.exporter), role: String(roles.exporter) } as any;
		expect(await filterRecords(rows, 'orders', 'export', reader, app.panel, { format: 'csv' })).toEqual([]);
		expect(await filterRecords(rows, 'orders', 'export', exporter, app.panel, { format: 'csv' })).toHaveLength(1);
	});

	it('the table shows the export actions to a role with the grant only', async () => {
		const names = (body: any) =>
			[...(body.schema?.headerActions ?? []), ...(body.schema?.bulkActions ?? [])].map((a: any) => a.name);
		const exporter = await (await app.as(users.exporter)).get<any>('/orders/schema/table');
		expect(names(exporter.body)).toEqual(['exportCsv', 'exportCsvSelected']);
		const named = await (await app.as(users.namedExport)).get<any>('/orders/schema/table');
		expect(names(named.body)).toEqual([]);
	});

	it('the editor shows export as a grant of its own, not as actions', async () => {
		const structure = await getPanelStructureData(app.panel);
		expect(structure.resources.orders.actions).toEqual(['refund']);
	});
});

describe('page block identifiers', () => {
	const user = () => ({ id: '1', role: String(roles.reader) }) as any;

	it('a resource table block (TableBlock.forResource) is keyed by its resource', async () => {
		const structure = await getPanelStructureData(app.panel);
		expect(structure.pages.reports.blocks).toContain('orders');
	});

	it('the filter and the editor use the same key for an untitled block', async () => {
		const structure = await getPanelStructureData(app.panel);
		const key = structure.pages.reports.blocks.find((b: string) => b !== 'orders')!;
		const blocks = (await ReportsPage.blocks()).map(b => b.toJSON());
		const em = app.panel.getEm().fork();
		const role: any = await em.findOne(
			(await import('../src/PermissionsPlugin')).PermissionsPlugin.getEntity() as any,
			roles.reader,
		);
		role.pages = { reports: { access: true, blocks: { orders: false, [key]: false } } };
		await em.flush();
		app.panel.getEm().clear();
		expect(await filterPageBlocks(blocks, user(), 'reports')).toEqual([]);
	});

	it('an index is not a key: a result block is not hidden by the page block at its index', async () => {
		const em = app.panel.getEm().fork();
		const role: any = await em.findOne(
			(await import('../src/PermissionsPlugin')).PermissionsPlugin.getEntity() as any,
			roles.reader,
		);
		role.pages = { reports: { access: true, blocks: { '0': false } } };
		await em.flush();
		app.panel.getEm().clear();
		const result = [{ type: 'stats' }];
		expect(await filterPageBlocks(result, user(), 'reports')).toEqual(result);
	});
});

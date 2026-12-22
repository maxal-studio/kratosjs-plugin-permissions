import { EntitySchema } from '@mikro-orm/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Action, BaseResource, BulkAction, FormBuilder, TableBuilder, TextColumn, TextInput } from '@maxal_studio/kratosjs';
import { startPanel, type TestPanel } from './panel';

/**
 * The CSV plugin adds its `exportCsv` / `exportCsvSelected` actions to every table through
 * `TableBuilder.configureUsing()`, not in the resource's `table()`. A 4.x role that named them
 * in `actions` (how exports were granted before 5.0) must not export: the export grant decides,
 * over HTTP, for both actions (core 5.0 refuses a plain export of such a table with 400
 * `export_action_required`: the action's name is required). An export sends only the role's columns
 * and the rows the resource's `scope` hook lets the user reach.
 */
const Invoice = new EntitySchema<any>({
	name: 'Invoice',
	properties: {
		id: { type: 'number', primary: true, autoincrement: true },
		title: { type: 'string' },
		secret: { type: 'string', nullable: true },
	} as any,
});

class InvoiceResource extends BaseResource {
	static slug = 'invoices';
	static entity = Invoice;
	static form() {
		return FormBuilder.make().schema([TextInput.make('title'), TextInput.make('secret')]);
	}
	static table() {
		return TableBuilder.make().columns([TextColumn.make('title'), TextColumn.make('secret')]);
	}
	static hooks() {
		return { scope: [async () => ({ title: { $ne: 'Out of scope' } })] } as any;
	}
}

const read = { access: true, read: true, create: false, update: false, delete: false };
let app: TestPanel;
const ids: Record<string, number> = {};
const users: Record<string, number> = {};

beforeAll(async () => {
	app = await startPanel({
		resources: [InvoiceResource],
		entities: [Invoice],
		configure: panel => {
			// What CsvExportPlugin.register() does
			TableBuilder.configureUsing(table => {
				if (table.getHeaderActions().some(action => action.getName() === 'exportCsv')) return;
				table.headerActions([...table.getHeaderActions(), Action.make('exportCsv').exportsTo('csv')]);
				table.bulkActions([...table.getBulkActions(), BulkAction.make('exportCsvSelected').exportsTo('csv')]);
			});
			panel.registerExporter('csv', rows => ({
				content: JSON.stringify(rows),
				contentType: 'text/csv',
				filename: 'invoices.csv',
			}));
		},
	});
	const grants: Record<string, any> = {
		legacy: { ...read, columns: 'readonly', actions: ['export', 'exportCsv', 'exportCsvSelected'] },
		exporter: { ...read, export: true, columns: { title: 'readonly' } },
	};
	for (const [slug, grant] of Object.entries(grants)) {
		users[slug] = await app.user(`${slug}@example.com`, await app.role(slug, { resources: { invoices: grant } }));
	}
	const em = app.panel.getEm().fork();
	const one: any = em.create(Invoice, { title: 'One', secret: 'S3CRET' });
	const hidden: any = em.create(Invoice, { title: 'Out of scope', secret: 'x' });
	await em.flush();
	ids.one = one.id;
	ids.hidden = hidden.id;
});
afterAll(async () => {
	TableBuilder.clearConfigurations();
	await app.close();
});

describe("the CSV plugin's export actions follow the export grant", () => {
	it('a role that names them in actions (the 4.x grant) cannot export', async () => {
		const client = await app.as(users.legacy);
		const statuses = [
			(await client.post<any>('/invoices/export', { format: 'csv' })).status,
			(await client.post<any>('/invoices/export', { format: 'csv', action: 'exportCsv' })).status,
			(
				await client.post<any>('/invoices/export', {
					format: 'csv',
					action: 'exportCsvSelected',
					recordIds: [ids.one],
				})
			).status,
		];
		// The plain export (no action name) of a table with export actions is malformed in core 5.0
		// (400 export_action_required, before any grant is looked at); both actions are refused (403)
		expect(statuses).toEqual([400, 403, 403]);
		const schema = await client.get<any>('/invoices/schema/table');
		expect([...(schema.body.schema?.headerActions ?? []), ...(schema.body.schema?.bulkActions ?? [])]).toEqual([]);
	});

	it("export: true exports the role's columns of the rows in scope", async () => {
		const client = await app.as(users.exporter);
		const res = await client.post<any>('/invoices/export', { format: 'csv', action: 'exportCsv' });
		expect(res.status).toBe(200);
		expect(JSON.parse(res.body)).toEqual([{ id: ids.one, _id: ids.one, title: 'One' }]);
		const selected = await client.post<any>('/invoices/export', {
			format: 'csv',
			action: 'exportCsvSelected',
			recordIds: [ids.hidden],
		});
		expect(JSON.parse(selected.body)).toEqual([]);
	});
});

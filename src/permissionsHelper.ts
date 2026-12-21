import { AuthUser, Panel, getLogger, type DataFilterDetails, type DataOperation } from '@maxal_studio/kratosjs';
import {
	IAdminPermissions,
	ResourcePermission,
	PagePermission,
	type FieldPermissions,
} from './entities/AdminPermissions';
import { getPermissionsEm, getPermissionsEntity, getPermissionsPanel } from './db';
import { traverseComponent } from './structureHelper';

/**
 * Role management is for super admins only: the roles resource and the Permissions page.
 * A role allowed to edit roles could grant itself anything, or rename itself to the
 * `admin` slug and become a super admin, so no permission entry can open them.
 */
export const ROLE_RESOURCE_SLUG = 'admin-roles';
export const PERMISSIONS_PAGE_SLUG = 'permissions';

type RolePermissions = {
	resources: Record<string, ResourcePermission>;
	pages: Record<string, PagePermission>;
};

/**
 * Default deny permissions (used when no permissions found for a role)
 */
const DEFAULT_DENY_PERMISSIONS = {
	resources: {},
	pages: {},
};

/**
 * Role ids (stringified) that are treated as super admins: they bypass all
 * permission checks. Populated from PermissionsPlugin options and/or at runtime
 * via {@link addSuperAdminRoleId} (e.g. from a seeder once the role id is known).
 */
const superAdminRoleIds = new Set<string>();

/** Replace the configured super-admin role ids. */
export function setSuperAdminRoleIds(ids: Array<string | number>): void {
	superAdminRoleIds.clear();
	for (const id of ids) {
		if (id !== null && id !== undefined) {
			superAdminRoleIds.add(String(id));
		}
	}
}

/** Add a single super-admin role id (e.g. after seeding the default admin role). */
export function addSuperAdminRoleId(id: string | number): void {
	if (id !== null && id !== undefined) {
		superAdminRoleIds.add(String(id));
	}
}

/**
 * Load a single AdminPermissions record by its primary key (the value stored on
 * the user's `role` relation). Returns null when not found or on error.
 */
async function loadRoleById(roleId: string | number): Promise<IAdminPermissions | null> {
	try {
		return await getPermissionsEm().findOne<IAdminPermissions>(getPermissionsEntity(), roleId as any);
	} catch (error) {
		getLogger().error(`[PermissionsPlugin] Error loading role ${roleId}`, { error });
		return null;
	}
}

/** The slug that makes a role a super admin when no ids are configured for it. */
export const SUPER_ADMIN_SLUG = 'admin';

/**
 * Whether a role row is a super admin role: its id is configured (`superAdminRoleIds`,
 * `markSuperAdminRole`), or its slug is `admin`. The one rule every check uses (the hooks,
 * the editor's role list, the `editPermissions` action, role deletes).
 */
export function isSuperAdminRole(record: Pick<IAdminPermissions, 'id' | 'role'> | null | undefined): boolean {
	if (!record) return false;
	if (record.id !== null && record.id !== undefined && superAdminRoleIds.has(String(record.id))) return true;
	return record.role === SUPER_ADMIN_SLUG;
}

/**
 * Whether the given user is a super admin (bypasses every permission check): the user's
 * role id is a super admin role ({@link isSuperAdminRole}).
 */
export async function isSuperAdmin(user: AuthUser | undefined): Promise<boolean> {
	const roleId = user?.role;
	if (roleId === null || roleId === undefined || roleId === '') {
		return false;
	}
	if (superAdminRoleIds.has(String(roleId))) {
		return true;
	}
	return isSuperAdminRole(await loadRoleById(roleId));
}

/**
 * Get permissions for a role id (the value stored on the user's `role` relation)
 * from the database. Returns default deny permissions if not found.
 */
export async function getPermissionsForRole(roleId: string | number | undefined): Promise<{
	resources: Record<string, ResourcePermission>;
	pages: Record<string, PagePermission>;
}> {
	if (roleId === null || roleId === undefined || roleId === '') {
		return DEFAULT_DENY_PERMISSIONS;
	}

	const permissions = await loadRoleById(roleId);
	if (!permissions) {
		return DEFAULT_DENY_PERMISSIONS;
	}

	return {
		resources: permissions.resources || {},
		pages: permissions.pages || {},
	};
}

/**
 * A field's (or column's) level from a role's `fields` (or `columns`). Deny by default:
 * - not set → `hidden` (the role sees none of the fields);
 * - `true`, `'all'` → `editable` for every field; `false`, `'none'` → `hidden`;
 * - `'editable'`, `'readonly'`, `'hidden'` → that level for every field;
 * - a map → the field's entry; a field not in the map is `hidden`.
 */
export function normalizeFieldPermission(
	permission: FieldPermissions | string | undefined,
	fieldName: string,
): 'hidden' | 'readonly' | 'editable' {
	if (permission === undefined || permission === null) {
		return 'hidden'; // Deny by default
	}

	// Boolean format
	if (typeof permission === 'boolean') {
		return permission ? 'editable' : 'hidden';
	}

	// String format
	if (typeof permission === 'string') {
		if (permission === 'all' || permission === 'true') {
			return 'editable';
		}
		if (permission === 'none' || permission === 'false') {
			return 'hidden';
		}
		// If it's a specific permission value, return it
		if (permission === 'hidden' || permission === 'readonly' || permission === 'editable') {
			return permission;
		}
		return 'hidden'; // Unknown string, deny by default
	}

	// Object format - check specific field
	if (typeof permission === 'object') {
		const fieldPermission = permission[fieldName];
		if (fieldPermission === 'hidden' || fieldPermission === 'readonly' || fieldPermission === 'editable') {
			return fieldPermission;
		}
		return 'hidden'; // Field not in object, deny by default
	}

	return 'hidden'; // Unknown format, deny by default
}

/**
 * Check if user has access to a resource operation
 */
export async function hasResourceAccess(
	user: AuthUser | undefined,
	resourceSlug: string,
	operation: 'create' | 'read' | 'update' | 'delete',
): Promise<boolean> {
	if (!user || !user.role) {
		return false;
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return true;
	}

	const permissions = await getPermissionsForRole(user.role);
	const resourcePermission = permissions.resources[resourceSlug];

	if (!resourcePermission) {
		return false; // Deny by default
	}

	if (!resourcePermission.access) {
		return false;
	}

	switch (operation) {
		case 'create':
			return resourcePermission.create === true;
		case 'read':
			return resourcePermission.read === true;
		case 'update':
			return resourcePermission.update === true;
		case 'delete':
			return resourcePermission.delete === true;
		default:
			return false;
	}
}

/** The name core gives an export that names no action (`POST /:slug/export` without `action`). */
export const EXPORT_ACTION = 'export';

/**
 * The names of a resource's export actions: its header and bulk actions that export to a
 * format (`Action.exportsTo(format)`, e.g. the CSV plugin's `exportCsv` and
 * `exportCsvSelected`), with the plugins' global table configuration applied.
 */
export function exportActionNames(panel: Panel | null, resourceSlug: string): Set<string> {
	const names = new Set<string>([EXPORT_ACTION]);
	const registered = panel?.getResources().get(resourceSlug);
	if (!panel || !registered) return names;
	try {
		const table = panel.resourceTable(registered).toJSON() as any;
		for (const action of [...(table?.headerActions ?? []), ...(table?.bulkActions ?? [])]) {
			if (action?.name && action.export) names.add(action.name);
		}
	} catch (error) {
		getLogger().error(`[PermissionsPlugin] Error reading the table of ${resourceSlug}`, { error });
	}
	return names;
}

/** Whether a role may export a resource's rows: `access`, `read` and `export: true`. */
function hasExportAccess(permissions: RolePermissions, resourceSlug: string): boolean {
	const resourcePermission = permissions.resources[resourceSlug];
	return (
		!!resourcePermission &&
		resourcePermission.access === true &&
		resourcePermission.read === true &&
		resourcePermission.export === true
	);
}

/**
 * Whether a user's role may run an action on a resource (row, bulk or header actions, and
 * exports). Super admins may run every action. An export (core's plain `export`, or an
 * action that `exportsTo` a format) needs the resource's `export` grant (with `access` and
 * `read`), whatever `actions` lists; any other action must be granted by name in `actions`.
 * Used by the panel's actionAccessCheck hook.
 */
export async function canRunAction(
	user: AuthUser | undefined,
	resourceSlug: string,
	actionName: string,
): Promise<boolean> {
	if (!user || !user.role) {
		return false;
	}
	if (await isSuperAdmin(user)) {
		return true;
	}
	if (resourceSlug === ROLE_RESOURCE_SLUG) {
		return false;
	}
	const permissions = await getPermissionsForRole(user.role);
	if (exportActionNames(getPermissionsPanel(), resourceSlug).has(actionName)) {
		return hasExportAccess(permissions, resourceSlug);
	}
	return hasActionAccess(permissions, resourceSlug, actionName);
}

/**
 * Get field permission for a specific field (internal version with pre-fetched permissions)
 */
function hasFieldAccess(
	permissions: RolePermissions,
	resourceSlug: string,
	fieldName: string,
): 'hidden' | 'readonly' | 'editable' {
	const resourcePermission = permissions.resources[resourceSlug];

	if (!resourcePermission || !resourcePermission.access) {
		return 'hidden';
	}

	return normalizeFieldPermission(resourcePermission.fields, fieldName);
}

/**
 * Get column permission for a specific column (internal version with pre-fetched permissions)
 */
function hasColumnAccess(
	permissions: RolePermissions,
	resourceSlug: string,
	columnName: string,
): 'hidden' | 'readonly' | 'editable' {
	const resourcePermission = permissions.resources[resourceSlug];

	if (!resourcePermission || !resourcePermission.access) {
		return 'hidden';
	}

	return normalizeFieldPermission(resourcePermission.columns, columnName);
}

/**
 * Check if user has access to a specific action (with pre-fetched permissions)
 */
function hasActionAccess(permissions: RolePermissions, resourceSlug: string, actionName: string): boolean {
	const resourcePermission = permissions.resources[resourceSlug];

	if (!resourcePermission || !resourcePermission.access) {
		return false;
	}

	// Handle both array and object formats for actions
	if (!resourcePermission.actions) {
		return false; // No actions allowed by default
	}

	// If actions is an array, check if it includes the action name
	if (Array.isArray(resourcePermission.actions)) {
		return resourcePermission.actions.includes(actionName);
	}

	// If actions is an object, check if the action name exists and is true
	if (typeof resourcePermission.actions === 'object') {
		return resourcePermission.actions[actionName] === true;
	}

	return false;
}

/**
 * Check if user has access to a specific widget (with pre-fetched permissions)
 */
function hasWidgetAccess(permissions: RolePermissions, resourceSlug: string, widgetName: string): boolean {
	const resourcePermission = permissions.resources[resourceSlug];

	if (!resourcePermission || !resourcePermission.access) {
		return false;
	}

	// Handle both array and object formats for widgets
	if (!resourcePermission.widgets) {
		return false; // No widgets allowed by default
	}

	// If widgets is an array, check if it includes the widget name
	if (Array.isArray(resourcePermission.widgets)) {
		return resourcePermission.widgets.includes(widgetName);
	}

	// If widgets is an object, check if the widget name exists and is true
	if (typeof resourcePermission.widgets === 'object') {
		return resourcePermission.widgets[widgetName] === true;
	}

	return false;
}

/**
 * Check if user has access to a page
 */
export async function hasPageAccess(user: AuthUser | undefined, pageSlug: string): Promise<boolean> {
	if (!user || !user.role) {
		return false;
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return true;
	}
	if (pageSlug === PERMISSIONS_PAGE_SLUG) {
		return false;
	}

	const permissions = await getPermissionsForRole(user.role);
	const pagePermission = permissions.pages[pageSlug];

	if (!pagePermission) {
		return false; // Deny by default
	}

	return pagePermission.access === true;
}

/**
 * Recursively filter a single component by permissions (handles .schema, .components, .tabs)
 */
function filterComponentByPermissions(component: any, permissions: RolePermissions, resourceSlug: string): any | null {
	// Field with name: apply permission
	if (component.name) {
		const permission = hasFieldAccess(permissions, resourceSlug, component.name);
		if (permission === 'hidden') {
			return null;
		}
		if (permission === 'readonly') {
			return { ...component, readOnly: true };
		}
	}

	// Nested .schema (Section, Group, Repeater); remove section if no fields left
	if (component.schema && Array.isArray(component.schema)) {
		const filtered = component.schema
			.map((nested: any) => filterComponentByPermissions(nested, permissions, resourceSlug))
			.filter((c: any) => c !== null);
		if (filtered.length === 0) {
			return null;
		}
		return { ...component, schema: filtered };
	}

	// Nested .components; remove container if no fields left
	if (component.components && Array.isArray(component.components)) {
		const filtered = component.components
			.map((nested: any) => filterComponentByPermissions(nested, permissions, resourceSlug))
			.filter((c: any) => c !== null);
		if (filtered.length === 0) {
			return null;
		}
		return { ...component, components: filtered };
	}

	// Tabs: each tab has its own schema; remove tabs with no fields left after filtering
	if (component.tabs && Array.isArray(component.tabs)) {
		const filteredTabs = component.tabs
			.map((tab: any) => {
				const tabSchema = tab?.schema;
				if (!tabSchema || !Array.isArray(tabSchema)) {
					return { ...tab, schema: [] };
				}
				const filtered = tabSchema
					.map((nested: any) => filterComponentByPermissions(nested, permissions, resourceSlug))
					.filter((c: any) => c !== null);
				return { ...tab, schema: filtered };
			})
			.filter((tab: any) => tab.schema && tab.schema.length > 0);
		if (filteredTabs.length === 0) {
			return null;
		}
		return { ...component, tabs: filteredTabs };
	}

	return component;
}

/**
 * Filter form schema based on permissions (includes fields inside tabs and nested components)
 */
export async function filterFormSchema(schema: any, user: AuthUser | undefined, resourceSlug: string): Promise<any> {
	if (!schema || !schema.components) {
		return schema;
	}

	if (!user || !user.role) {
		return {
			...schema,
			components: [],
		};
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return schema;
	}

	const permissions = await getPermissionsForRole(user.role);

	const filteredComponents = schema.components
		.map((component: any) => filterComponentByPermissions(component, permissions, resourceSlug))
		.filter((c: any) => c !== null);

	return {
		...schema,
		components: filteredComponents,
	};
}

/**
 * The names of the widgets a role may see on a resource (`widgets`, deny by default).
 * @internal used by the widget endpoint's refusal
 */
export function grantedWidgets(
	permissions: RolePermissions,
	resourceSlug: string,
	names: string[],
): { granted: string[]; denied: string[] } {
	const granted: string[] = [];
	const denied: string[] = [];
	for (const name of names) (hasWidgetAccess(permissions, resourceSlug, name) ? granted : denied).push(name);
	return { granted, denied };
}

/**
 * Filter table schema based on permissions. Columns follow `columns`, row/bulk/header actions
 * follow `actions` by name, except export actions (`exportsTo(format)`), which follow the
 * resource's `export` grant; widgets follow `widgets`; tabs follow `tabs` when it is set.
 */
export async function filterTableSchema(schema: any, user: AuthUser | undefined, resourceSlug: string): Promise<any> {
	if (!schema) {
		return schema;
	}

	if (!user || !user.role) {
		return {
			...schema,
			columns: [],
			actions: [],
			bulkActions: [],
			headerActions: [],
			widgets: [],
		};
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return schema;
	}

	// Fetch permissions once for all column checks
	const permissions = await getPermissionsForRole(user.role);
	const canExport = hasExportAccess(permissions, resourceSlug);
	const actionAllowed = (action: any) => {
		if (!action?.name) return true;
		if (action.export) return canExport;
		return hasActionAccess(permissions, resourceSlug, action.name);
	};

	// Filter columns
	if (schema.columns && Array.isArray(schema.columns)) {
		const filteredColumns = schema.columns.map((column: any) => {
			if (column.name) {
				const permission = hasColumnAccess(permissions, resourceSlug, column.name);
				if (permission === 'hidden') {
					return null; // Remove column
				}
				if (permission === 'readonly') {
					return { ...column, readOnly: true };
				}
			}
			return column;
		});
		schema.columns = filteredColumns.filter((c: any) => c !== null);
	}

	for (const key of ['actions', 'bulkActions', 'headerActions'] as const) {
		if (Array.isArray(schema[key])) {
			schema[key] = schema[key].filter(actionAllowed);
		}
	}

	// Filter widgets
	if (schema.widgets && Array.isArray(schema.widgets)) {
		schema.widgets = schema.widgets.filter(
			(widget: any) => !widget?.name || hasWidgetAccess(permissions, resourceSlug, widget.name),
		);
	}

	// Filter tabs (using already fetched permissions)
	if (schema.tabs && Array.isArray(schema.tabs)) {
		const resourcePermission = permissions.resources[resourceSlug];

		if (!resourcePermission || !resourcePermission.access) {
			// No access - hide all tabs
			schema.tabs = [];
		} else if (resourcePermission.tabs) {
			const tabsPermission = resourcePermission.tabs;
			if (Array.isArray(tabsPermission)) {
				// Only show tabs that are in the permissions array
				schema.tabs = schema.tabs.filter((tab: any) => tabsPermission.includes(tab.key));
			}
		}
		// If tabs permission is not set but access is granted, show all tabs (default behavior)
	}

	return schema;
}

/**
 * The key a page block's permission is stored under (`pages[slug].blocks[key]`), the same
 * for the filter and the editor: the block's title; for a widget block its label or name;
 * else the form block's name, the table's resource (`TableBlock.forResource(slug)` or a
 * table block's own resource), an explicit id or name; else `block-<type>`. Never the
 * block's position: a form block's result blocks would otherwise share the page's keys.
 */
export function blockIdentifier(block: any): string {
	if (block?.title) return String(block.title);
	if (block?.type === 'widget' && block.widget) {
		const name = block.widget.label || block.widget.name;
		if (name) return String(name);
	}
	const key = block?.form?.name || block?.table?.resource || block?.resource || block?.id || block?.name;
	return key ? String(key) : `block-${block?.type ?? 'block'}`;
}

/**
 * Filter page blocks based on permissions (internal version with pre-fetched permissions)
 */
function filterPageBlocksInternal(blocks: any[], permissions: RolePermissions, pageSlug: string): any[] {
	if (!blocks || !Array.isArray(blocks)) {
		return blocks;
	}

	const pagePermission = permissions.pages[pageSlug];

	if (!pagePermission || !pagePermission.access) {
		return []; // No access to page
	}

	const blockPermissions = pagePermission.blocks || {};

	const filteredBlocks = blocks.map((block: any) => {
		// Visible unless its key is set to hidden (false / 'hidden')
		const blockPermission = blockPermissions[blockIdentifier(block)];
		if (blockPermission !== undefined && blockPermission !== true && blockPermission !== 'visible') {
			return null; // Remove block
		}

		// Recursively filter blocks in tabs
		if (block.type === 'tabs' && block.tabs && Array.isArray(block.tabs)) {
			const filteredTabs = block.tabs.map((tab: any) => {
				if (tab.blocks && Array.isArray(tab.blocks)) {
					return {
						...tab,
						blocks: filterPageBlocksInternal(tab.blocks, permissions, pageSlug),
					};
				}
				return tab;
			});
			return {
				...block,
				tabs: filteredTabs,
			};
		}

		return block;
	});

	return filteredBlocks.filter((b: any) => b !== null);
}

/**
 * Filter page blocks based on permissions
 */
export async function filterPageBlocks(blocks: any[], user: AuthUser | undefined, pageSlug: string): Promise<any[]> {
	if (!blocks || !Array.isArray(blocks)) {
		return blocks;
	}

	if (!user || !user.role) {
		return []; // No blocks if not authenticated
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return blocks;
	}

	// Fetch permissions once for all block checks
	const permissions = await getPermissionsForRole(user.role);

	return filterPageBlocksInternal(blocks, permissions, pageSlug);
}

/** The names a resource's records are filtered by: form fields and table columns. */
interface ResourceFieldNames {
	/** Form fields (inside tabs and nested components too). */
	fields: Set<string>;
	/** Table columns, extra fields and populate paths. Dotted names reach into relations. */
	columns: Set<string>;
}

/** Names per resource class: forms and tables are built once, not on every request. */
const fieldNamesCache = new WeakMap<object, ResourceFieldNames>();

/**
 * The form field and table column names of a resource. Only these are filtered: values a
 * hook or the ORM adds under other names pass.
 */
function getResourceFieldNames(panel: Panel | null, resourceSlug: string): ResourceFieldNames {
	const empty = { fields: new Set<string>(), columns: new Set<string>() };
	const registered = panel?.getResources().get(resourceSlug);
	if (!registered) return empty;
	const ResourceClass = registered.resourceClass;
	const cached = fieldNamesCache.get(ResourceClass);
	if (cached) return cached;

	try {
		const formBuilderOrSchema = ResourceClass.form();
		const formSchema = (formBuilderOrSchema as any).toJSON
			? (formBuilderOrSchema as any).toJSON()
			: formBuilderOrSchema;
		const fields = new Set<string>();
		const formComponents = formSchema?.components as any[] | undefined;
		if (Array.isArray(formComponents)) {
			for (const component of formComponents) {
				traverseComponent(component, comp => {
					if (comp.name) fields.add(comp.name);
				});
			}
		}

		const tableSchema = ResourceClass.table().toJSON?.() ?? ResourceClass.table();
		const table = tableSchema as any;
		const columns = new Set<string>();
		const add = (name: unknown) => {
			if (typeof name === 'string' && name) columns.add(name);
		};
		if (Array.isArray(table?.columns)) for (const column of table.columns) add(column?.name);
		if (Array.isArray(table?.extraFields)) for (const name of table.extraFields) add(name);
		if (Array.isArray(table?.populate)) for (const item of table.populate) add(item?.path ?? item);

		const names = { fields, columns };
		fieldNamesCache.set(ResourceClass, names);
		return names;
	} catch (error) {
		getLogger().error(`[PermissionsPlugin] Error reading the form and table of ${resourceSlug}`, { error });
		return empty;
	}
}

/** A copy of `record` without the value at a dotted path (`author.email`), arrays included. */
function withoutPath(record: any, path: string[]): any {
	if (!record || typeof record !== 'object') return record;
	if (Array.isArray(record)) return record.map(item => withoutPath(item, path));
	const [head, ...rest] = path;
	if (!(head in record)) return record;
	const copy = { ...record };
	if (rest.length === 0) delete copy[head];
	else copy[head] = withoutPath(record[head], rest);
	return copy;
}

/**
 * Filter a single record by removing hidden fields based on permissions.
 *
 * Lists and exports follow the column permissions (a form-only field follows its field
 * permission); a single record (and an action's records) follows the field permissions (a
 * table-only column follows its column permission). A hidden dotted column
 * (`author.email`) removes that value from the populated relation.
 */
function filterRecordFields(
	record: any,
	resourceSlug: string,
	operation: DataOperation,
	names: ResourceFieldNames,
	permissions: RolePermissions,
): any {
	if (!record || typeof record !== 'object') {
		return record;
	}

	const fieldHidden = (name: string) => hasFieldAccess(permissions, resourceSlug, name) === 'hidden';
	const columnHidden = (name: string) => hasColumnAccess(permissions, resourceSlug, name) === 'hidden';
	const isList = operation === 'list' || operation === 'export';

	let filteredRecord: any = {};

	// Always include system fields (_id, createdAt, updatedAt, etc.)
	const systemFields = ['_id', 'id', 'createdAt', 'updatedAt', '__v'];

	for (const [key, value] of Object.entries(record)) {
		if (systemFields.includes(key)) {
			filteredRecord[key] = value;
			continue;
		}

		const inForm = names.fields.has(key);
		const inTable = names.columns.has(key);
		// Not in the form or the table: a computed value or one a hook added
		if (!inForm && !inTable) {
			filteredRecord[key] = value;
			continue;
		}

		const hidden = isList
			? inTable
				? columnHidden(key)
				: fieldHidden(key)
			: inForm
				? fieldHidden(key)
				: columnHidden(key);
		if (hidden) continue;

		filteredRecord[key] = value;
	}

	// Dotted columns read into populated relations
	for (const name of names.columns) {
		if (!name.includes('.')) continue;
		const path = name.split('.');
		if (systemFields.includes(path[path.length - 1])) continue;
		if (!(path[0] in filteredRecord)) continue;
		if (columnHidden(name)) filteredRecord = withoutPath(filteredRecord, path);
	}

	return filteredRecord;
}

/**
 * Whether a role may do `operation` on a resource's records at all (always with `access`):
 * - `list`, `findById`, `read`: `read`; `create`, `update`, `delete`: that flag;
 * - `action`: `read` and the action (`details.action`) granted by name in `actions` (not
 *   `update`: an action that writes also needs `update`, which core checks for `.writes()`);
 * - `export`: `read` and `export: true`.
 * Unknown operations are refused.
 */
function operationAllowed(
	permissions: RolePermissions,
	resourceSlug: string,
	operation: DataOperation,
	details?: DataFilterDetails,
): boolean {
	const resourcePermission = permissions.resources[resourceSlug];
	if (!resourcePermission || resourcePermission.access !== true) return false;
	switch (operation) {
		case 'list':
		case 'findById':
		case 'read':
			return resourcePermission.read === true;
		case 'create':
			return resourcePermission.create === true;
		case 'update':
			return resourcePermission.update === true;
		case 'delete':
			return resourcePermission.delete === true;
		case 'action':
			return (
				resourcePermission.read === true &&
				typeof details?.action === 'string' &&
				hasActionAccess(permissions, resourceSlug, details.action)
			);
		case 'export':
			return hasExportAccess(permissions, resourceSlug);
		default:
			return false;
	}
}

/**
 * Filter records based on permissions (the panel's dataFilter hook): no records when the
 * role may not do `operation` on the resource, else each record without the fields and
 * columns the role may not see.
 */
export async function filterRecords(
	records: any[],
	resourceSlug: string,
	operation: DataOperation,
	user: AuthUser | undefined,
	panel?: Panel | null,
	details?: DataFilterDetails,
): Promise<any[]> {
	if (!user || !user.role) {
		// No user or role - deny all records
		return [];
	}

	// Super admins bypass every check
	if (await isSuperAdmin(user)) {
		return records;
	}
	if (resourceSlug === ROLE_RESOURCE_SLUG) {
		return [];
	}

	const permissions = await getPermissionsForRole(user.role);
	if (!operationAllowed(permissions, resourceSlug, operation, details)) {
		return [];
	}

	// The form fields and table columns: only these are filtered
	const names = getResourceFieldNames(panel || null, resourceSlug);

	return records.map(record => filterRecordFields(record, resourceSlug, operation, names, permissions));
}

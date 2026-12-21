import type {
	FieldPermissions,
	PermissionLevel,
	PermissionsData,
	ResourcePermission,
	ResourceStatus,
	StructureResource,
} from './types';

const LEVELS: PermissionLevel[] = ['hidden', 'readonly', 'editable'];

/**
 * A field's level from a role's `fields`/`columns`, read as the server reads it
 * (`normalizeFieldPermission`): not set → hidden; `true`/`'all'` → editable; `false`/`'none'`
 * → hidden; a level → that level for every name; a map → the name's entry, else hidden.
 */
export function levelOf(permission: FieldPermissions | string | undefined | null, name: string): PermissionLevel {
	if (permission === undefined || permission === null) return 'hidden';
	if (typeof permission === 'boolean') return permission ? 'editable' : 'hidden';
	if (typeof permission === 'string') {
		if (permission === 'all' || permission === 'true') return 'editable';
		return LEVELS.includes(permission as PermissionLevel) ? (permission as PermissionLevel) : 'hidden';
	}
	if (typeof permission === 'object') {
		const level = (permission as Record<string, unknown>)[name];
		return LEVELS.includes(level as PermissionLevel) ? (level as PermissionLevel) : 'hidden';
	}
	return 'hidden';
}

function isLevelMap(value: unknown): value is Record<string, PermissionLevel> {
	return !!value && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Set one field's (or column's) level. A shorthand (`'readonly'`, `'all'`, …) is first
 * spelled out for every name, so the others keep the level they had.
 */
export function setFieldLevel(
	perm: ResourcePermission,
	key: 'fields' | 'columns',
	allNames: string[],
	name: string,
	level: PermissionLevel,
): void {
	const current = perm[key];
	if (!isLevelMap(current)) {
		const expanded: Record<string, PermissionLevel> = {};
		for (const each of allNames) expanded[each] = levelOf(current, each);
		perm[key] = expanded;
	}
	(perm[key] as Record<string, PermissionLevel>)[name] = level;
}

export function createDefaultResourcePermission(): ResourcePermission {
	return {
		access: false,
		create: false,
		read: false,
		update: false,
		delete: false,
		export: false,
		fields: {},
		columns: {},
		actions: {},
		widgets: {},
		// No tabs: every tab, as the server reads it (see isTabAllowed)
	};
}

export function ensureResourcePermission(data: PermissionsData, resourceSlug: string): ResourcePermission {
	if (!data.resources[resourceSlug]) {
		data.resources[resourceSlug] = createDefaultResourcePermission();
	}
	const perm = data.resources[resourceSlug];
	if (!perm.fields) perm.fields = {};
	if (!perm.columns) perm.columns = {};
	if (!perm.actions) perm.actions = {};
	if (!perm.widgets) perm.widgets = {};
	// `tabs` stays unset when the role has none: the server then shows every tab
	return perm;
}

/**
 * Whether a role may see a table tab, read as the server reads it (`filterTableSchema`):
 * `tabs` left out → every tab; else the tab's entry.
 */
export function isTabAllowed(perm: ResourcePermission, tab: string): boolean {
	if (perm.tabs === undefined || perm.tabs === null) return true;
	return perm.tabs[tab] === true;
}

/**
 * Allow or deny one tab. A role without `tabs` (every tab) is first spelled out with every
 * tab allowed, so the others stay allowed.
 */
export function setTabAllowed(perm: ResourcePermission, allTabs: string[], tab: string, allowed: boolean): void {
	if (perm.tabs === undefined || perm.tabs === null) {
		perm.tabs = Object.fromEntries(allTabs.map(each => [each, true]));
	}
	perm.tabs[tab] = allowed;
}

export function getFieldLevel(perm: ResourcePermission, fieldName: string): PermissionLevel {
	return levelOf(perm.fields, fieldName);
}

export function getColumnLevel(perm: ResourcePermission, columnName: string): PermissionLevel {
	return levelOf(perm.columns, columnName);
}

export function setAllFieldLevels(perm: ResourcePermission, fieldNames: string[], level: PermissionLevel): void {
	const fields: Record<string, PermissionLevel> = isLevelMap(perm.fields) ? perm.fields : {};
	for (const name of fieldNames) {
		fields[name] = level;
	}
	perm.fields = fields;
}

export function setAllColumnLevels(perm: ResourcePermission, columnNames: string[], level: PermissionLevel): void {
	const columns: Record<string, PermissionLevel> = isLevelMap(perm.columns) ? perm.columns : {};
	for (const name of columnNames) {
		columns[name] = level;
	}
	perm.columns = columns;
}

export function grantFullResourceAccess(perm: ResourcePermission, resourceInfo: StructureResource): void {
	perm.access = true;
	perm.create = true;
	perm.read = true;
	perm.update = true;
	perm.delete = true;
	if (resourceInfo.exportable) perm.export = true;

	const fieldNames = resourceInfo.fields.map(f => f.name);
	const columnNames = [...resourceInfo.columns.map(c => c.name), ...resourceInfo.extraFields.map(c => c.name)];
	setAllFieldLevels(perm, fieldNames, 'editable');
	setAllColumnLevels(perm, columnNames, 'editable');

	if (!perm.actions) perm.actions = {};
	for (const action of resourceInfo.actions) {
		perm.actions[action] = true;
	}
	if (!perm.widgets) perm.widgets = {};
	for (const widget of resourceInfo.widgets) {
		perm.widgets[widget] = true;
	}
	if (!perm.tabs) perm.tabs = {};
	for (const tab of resourceInfo.tabs) {
		perm.tabs[tab] = true;
	}
}

export function resetResourceAccess(perm: ResourcePermission, resourceInfo: StructureResource): void {
	perm.access = false;
	perm.create = false;
	perm.read = false;
	perm.update = false;
	perm.delete = false;
	perm.export = false;

	const fieldNames = resourceInfo.fields.map(f => f.name);
	const columnNames = [...resourceInfo.columns.map(c => c.name), ...resourceInfo.extraFields.map(c => c.name)];
	setAllFieldLevels(perm, fieldNames, 'hidden');
	setAllColumnLevels(perm, columnNames, 'hidden');

	if (!perm.actions) perm.actions = {};
	for (const action of resourceInfo.actions) {
		perm.actions[action] = false;
	}
	if (!perm.widgets) perm.widgets = {};
	for (const widget of resourceInfo.widgets) {
		perm.widgets[widget] = false;
	}
	if (!perm.tabs) perm.tabs = {};
	for (const tab of resourceInfo.tabs) {
		perm.tabs[tab] = false;
	}
}

export function getResourceStatus(
	perm: ResourcePermission | undefined,
	resourceInfo: StructureResource,
): ResourceStatus {
	if (!perm?.access) return 'disabled';

	const crudComplete = perm.create && perm.read && perm.update && perm.delete;
	if (!crudComplete) return 'partial';

	const allFieldsEditable = resourceInfo.fields.every(f => getFieldLevel(perm, f.name) === 'editable');
	const allColumnsEditable = [...resourceInfo.columns, ...resourceInfo.extraFields].every(
		c => getColumnLevel(perm, c.name) === 'editable',
	);

	if (!allFieldsEditable || !allColumnsEditable) return 'partial';

	return 'enabled';
}

export function countEnabledResources(data: PermissionsData, resourceSlugs: string[]): number {
	return resourceSlugs.filter(slug => data.resources[slug]?.access).length;
}

export function countEnabledPages(data: PermissionsData, pageSlugs: string[]): number {
	return pageSlugs.filter(slug => data.pages[slug]?.access).length;
}

export function groupResourcesByNav(
	resources: Record<string, StructureResource>,
): Map<string, [string, StructureResource][]> {
	const groupMap = new Map<string, [string, StructureResource][]>();
	for (const [slug, info] of Object.entries(resources)) {
		const group = info.navigationGroup ?? 'Other';
		if (!groupMap.has(group)) groupMap.set(group, []);
		groupMap.get(group)!.push([slug, info]);
	}
	for (const entries of groupMap.values()) {
		entries.sort((a, b) => a[1].label.localeCompare(b[1].label));
	}
	return groupMap;
}

export const GROUP_ICONS: Record<string, string> = {
	'User Management': 'Users',
	Content: 'FileText',
	Finance: 'Landmark',
	'Live Sessions': 'Radio',
	Live: 'Zap',
	Commerce: 'ShoppingBag',
	System: 'Settings',
	Other: 'Database',
};

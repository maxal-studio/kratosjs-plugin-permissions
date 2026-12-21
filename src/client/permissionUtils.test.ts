import { describe, expect, it } from 'vitest';
import { normalizeFieldPermission } from '../permissionsHelper';
import {
	createDefaultResourcePermission,
	ensureResourcePermission,
	getColumnLevel,
	getFieldLevel,
	getResourceStatus,
	isTabAllowed,
	setFieldLevel,
	setTabAllowed,
} from './permissionUtils';

/**
 * Gamnoid #30: the server accepts `fields`/`columns` as `'all' | 'readonly' | 'editable'`
 * (and `true`/`false`), but the editor read only per-name maps: a role saved with
 * `fields: 'readonly'` showed every field as hidden, and a save overwrote it.
 */
const levels = ['all', 'editable', 'readonly', 'hidden', 'none', true, false, undefined] as const;

describe('the editor reads the shorthands as the server does', () => {
	it.each(levels)('%s', value => {
		const perm: any = { access: true, fields: value, columns: value };
		expect(getFieldLevel(perm, 'title')).toBe(normalizeFieldPermission(value as any, 'title'));
		expect(getColumnLevel(perm, 'title')).toBe(normalizeFieldPermission(value as any, 'title'));
	});

	it('keeps a shorthand when the editor loads a role', () => {
		const data: any = {
			role: 'r',
			resources: { posts: { access: true, fields: 'readonly', columns: 'all' } },
			pages: {},
		};
		const perm = ensureResourcePermission(data, 'posts');
		expect(perm.fields).toBe('readonly');
		expect(perm.columns).toBe('all');
	});

	it('changing one field of a shorthand keeps the other fields at the shorthand level', () => {
		const perm: any = { access: true, fields: 'readonly' };
		setFieldLevel(perm, 'fields', ['title', 'body', 'slug'], 'title', 'editable');
		expect(perm.fields).toEqual({ title: 'editable', body: 'readonly', slug: 'readonly' });
	});

	it("a role with every CRUD flag and fields: 'all' is fully enabled", () => {
		const perm: any = {
			access: true,
			create: true,
			read: true,
			update: true,
			delete: true,
			fields: 'all',
			columns: true,
		};
		const info: any = { fields: [{ name: 'title' }], columns: [{ name: 'title' }], extraFields: [] };
		expect(getResourceStatus(perm, info)).toBe('enabled');
	});
});

/**
 * Tabs are allowed by default on the server (`tabs` left out: every tab). The editor gave a
 * role without `tabs` an empty map, so it showed every tab unchecked, and its next save wrote
 * `tabs: []`, which hides every tab.
 */
describe('the editor reads tabs as the server does', () => {
	it('a role without tabs keeps them unset when the editor loads it (every tab allowed)', () => {
		const data: any = { role: 'r', resources: { posts: { access: true, read: true } }, pages: {} };
		const perm = ensureResourcePermission(data, 'posts');
		expect(perm.tabs).toBeUndefined();
		expect(createDefaultResourcePermission().tabs).toBeUndefined();
		expect(['drafts', 'published'].map(tab => isTabAllowed(perm, tab))).toEqual([true, true]);
	});

	it('unchecking one tab of a role without tabs keeps the others allowed', () => {
		const perm: any = { access: true };
		setTabAllowed(perm, ['drafts', 'published'], 'drafts', false);
		expect(perm.tabs).toEqual({ drafts: false, published: true });
	});

	it('a saved list or map is read per tab', () => {
		expect(isTabAllowed({ tabs: { drafts: true } } as any, 'drafts')).toBe(true);
		expect(isTabAllowed({ tabs: { drafts: true } } as any, 'published')).toBe(false);
		expect(isTabAllowed({ tabs: {} } as any, 'drafts')).toBe(false);
	});
});

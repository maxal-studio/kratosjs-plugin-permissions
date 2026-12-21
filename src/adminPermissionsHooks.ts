import {
	BadRequestError,
	ConflictError,
	ForbiddenError,
	t,
	type HookContext,
	type ResourceHooks,
} from '@maxal_studio/kratosjs';
import { isSuperAdminRole } from './permissionsHelper';
import { getPermissionsEntity } from './db';

/**
 * Serializes a name into a role slug:
 * - Convert to lowercase
 * - Replace spaces with underscores
 * - Remove numbers
 * - Remove all special characters (keep only letters and underscores)
 */
export const serializeRole = (name: string | undefined): string => {
	if (!name || typeof name !== 'string') return '';

	// Convert to lowercase
	let role = name.toLowerCase();

	// Replace spaces with underscores
	role = role.replace(/\s+/g, '_');

	// Remove numbers
	role = role.replace(/\d+/g, '');

	// Remove all special characters except letters and underscores
	role = role.replace(/[^a-z_]/g, '');

	// Remove multiple consecutive underscores
	role = role.replace(/_+/g, '_');

	// Remove leading/trailing underscores
	role = role.replace(/^_+|_+$/g, '');

	return role;
};

/** How the `admin-roles` hooks behave (set by `PermissionsPlugin.register()`). */
interface RoleHooksConfig {
	/** `fixedRoles: true`: no create, delete or rename. */
	fixedRoles: boolean;
	/** The app's user entity (with the `role` relation), to refuse deleting a role in use. */
	userEntity?: unknown;
}

const config: RoleHooksConfig = { fixedRoles: false };

/** @internal Called by the plugin's `register()`. */
export function configureRoleHooks(options: Partial<RoleHooksConfig>): void {
	config.fixedRoles = options.fixedRoles === true;
	config.userEntity = options.userEntity;
}

/**
 * The permissions a save from the Permissions editor writes, carried past the form's
 * validation (the `admin-roles` form has no `resources`/`pages` fields, so a client can
 * never set them through the resource's own update route; JSON cannot hold a symbol key).
 */
export const EDITOR_PERMISSIONS = Symbol('kratosjs.permissions.editorSave');
const carried = new WeakMap<object, { resources: unknown; pages: unknown }>();

const refuseFixed = () => new ForbiddenError(t('permissions:errors.roles_fixed'), { code: 'roles_fixed' });

/**
 * Hooks of the `admin-roles` resource:
 * - create: the slug (`role`) comes from the given slug or the name, serialized; one that
 *   serializes to nothing is refused (400 `role_slug_invalid`);
 * - update: the slug never changes (a different one is refused, 400 `role_slug_fixed`);
 * - delete: a super admin role, or a role users still have, is refused (403
 *   `super_admin_role`, 409 `role_in_use`);
 * - with `fixedRoles: true`: create, delete and a change of name are refused (403
 *   `roles_fixed`); descriptions and permissions can still be edited.
 */
export const adminPermissionsHooks: ResourceHooks = {
	beforeCreate: [
		async (ctx: HookContext) => {
			if (config.fixedRoles) throw refuseFixed();
			const data = ctx.input.data?.[0];
			if (!data) return;
			const given = typeof data.role === 'string' && data.role.trim() !== '' ? data.role : data.name;
			data.role = serializeRole(given);
			if (!data.role) {
				throw new BadRequestError(t('permissions:errors.role_slug_invalid'), {
					code: 'role_slug_invalid',
					details: { field: 'name' },
				});
			}
		},
	],
	beforeValidate: [
		async (ctx: HookContext) => {
			const data = ctx.input.data?.[0];
			const payload = data?.[EDITOR_PERMISSIONS];
			if (payload) carried.set(ctx, payload);
		},
	],
	afterValidate: [
		async (ctx: HookContext) => {
			const payload = carried.get(ctx);
			if (!payload || !ctx.input.data) return;
			ctx.input.data[0] = { ...(ctx.input.data[0] ?? {}), resources: payload.resources, pages: payload.pages };
		},
	],
	beforeUpdate: [
		async (ctx: HookContext) => {
			const data = ctx.input.data?.[0];
			if (!data) return;
			const previous = ctx.output?.previous?.[0];
			if ('role' in data) {
				const sent = typeof data.role === 'string' ? data.role : '';
				if (previous && sent !== '' && sent !== previous.role) {
					throw new BadRequestError(t('permissions:errors.role_slug_fixed'), {
						code: 'role_slug_fixed',
						details: { field: 'role' },
					});
				}
				// The slug is set once, at create
				delete data.role;
			}
			if (config.fixedRoles && 'name' in data && previous && data.name !== previous.name) {
				throw refuseFixed();
			}
		},
	],
	beforeDelete: [
		async (ctx: HookContext) => {
			if (config.fixedRoles) throw refuseFixed();
			const ids = ctx.input.ids ?? [];
			if (ids.length === 0) return;
			const em: any = ctx.em ?? (ctx.adapter as any).getEm();
			const rows = await em.find(getPermissionsEntity(), { id: { $in: ids } } as any);
			if (rows.some((row: any) => isSuperAdminRole(row))) {
				throw new ForbiddenError(t('permissions:errors.super_admin_role'), { code: 'super_admin_role' });
			}
			if (config.userEntity) {
				const users = await em.count(config.userEntity, {
					role: { $in: rows.map((row: any) => row.id) },
				} as any);
				if (users > 0) {
					throw new ConflictError(t('permissions:errors.role_in_use', { count: users }), {
						code: 'role_in_use',
						details: { users },
					});
				}
			}
		},
	],
};

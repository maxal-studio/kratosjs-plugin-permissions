import {
  Plugin,
  Panel,
  AuthUser,
  PanelMetadata,
  KratosRequest,
  KratosReply,
  KratosMiddleware,
  adminRoute,
  t,
  ForbiddenError,
  getLogger,
  getRequestContext,
  sendError,
  primaryKeyWhere,
  requireFreshAuth,
  type DataFilterDetails,
  type DataOperation,
  type HookContext,
} from "@maxal_studio/kratosjs";
import { PermissionsPage } from "./PermissionsPage";
import {
  getPermissionsForRole,
  filterFormSchema,
  filterTableSchema,
  filterPageBlocks,
  hasPageAccess,
  filterRecords,
  canRunAction,
  isSuperAdmin,
  grantedWidgets,
  setSuperAdminRoleIds,
  addSuperAdminRoleId,
  ROLE_RESOURCE_SLUG,
  PERMISSIONS_PAGE_SLUG,
} from "./permissionsHelper";
import {
  getPermissions,
  savePermissions,
  getAllRoles,
  getStructure,
} from "./permissionsController";
import {
  createAdminPermissionsEntity,
  type IAdminPermissions,
} from "./entities/AdminPermissions";
import type { EntitySchema } from "@mikro-orm/core";
import { Migration20250103000002CreateAdminPermissions } from "./migrations/sql/Migration20250103000002CreateAdminPermissions";
import { AdminPermissionsResource } from "./AdminPermissionsResource";
import { configureRoleHooks } from "./adminPermissionsHooks";
// Translations
import en from "./lang/en";
import sq from "./lang/sq";

// Store panel reference for PermissionsPage and permissionsHelper
let panelInstance: Panel | null = null;
// Store the driver-specific AdminPermissions entity so controllers/helpers can
// pass the entity reference to MikroORM (v7 no longer accepts string entity names)
let entityInstance: EntitySchema<IAdminPermissions> | null = null;

/**
 * Route middleware: 403 unless the signed-in user is a super admin. Guards the
 * Permissions page's endpoints (reading and saving every role's permissions).
 */
export async function superAdminOnly(
  req: KratosRequest,
  res: KratosReply,
  next: () => Promise<void>,
): Promise<void> {
  if (!(await isSuperAdmin(req.authUser))) {
    sendError(res, new ForbiddenError(t("permissions:super_admin_only")), req);
    return;
  }
  await next();
}

/** The role id a `role` value refers to: an id, a `{ id }` reference, or none. */
function roleIdOf(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "object") {
    const ref = value as { id?: unknown; _id?: unknown };
    const id = ref.id ?? ref._id;
    return id === null || id === undefined ? null : String(id);
  }
  return String(value);
}

/**
 * Hooks for every resource on the user entity. A user who is not a super admin may not:
 * - set a user's `role` on create, or change it on update;
 * - update or delete a super admin user (their password, email or account).
 * An unchanged role passes, so editing other fields with a form that resends it works.
 * Super admins may do all of these. A role change (or a new user with a role) also runs
 * `confirmRoleChange` when given: the plugin passes core's fresh-auth check for
 * `'permissions.save'`, since giving a user a role changes their permissions as much as
 * editing the role does.
 */
export function roleAssignmentHooks(
  userEntity: unknown,
  confirmRoleChange?: () => Promise<void>,
) {
  const loadUsers = async (ctx: HookContext) => {
    const em = (ctx.adapter as any).getEm();
    const users: any[] = [];
    for (const id of ctx.input.ids ?? []) {
      users.push(
        await em.findOne(userEntity as any, primaryKeyWhere(em, userEntity, id) as any),
      );
    }
    return users;
  };
  const isSuperAdminUser = (user: any) => {
    const roleId = roleIdOf(user?.role);
    return roleId === null ? Promise.resolve(false) : isSuperAdmin({ role: roleId } as any);
  };

  const guard = async (ctx: HookContext) => {
    const rows = (ctx.input.data ?? []).filter(
      (row: any) => row && typeof row === "object" && "role" in row,
    );
    if (await isSuperAdmin(ctx.user)) {
      if (confirmRoleChange && rows.length > 0 && ctx.operation !== "delete") {
        let changes = ctx.operation === "create" && rows.some((row: any) => roleIdOf(row.role) !== null);
        if (ctx.operation === "update") {
          for (const existing of await loadUsers(ctx)) {
            const current = roleIdOf(existing?.role);
            if (rows.some((row: any) => roleIdOf(row.role) !== current)) changes = true;
          }
        }
        if (changes) await confirmRoleChange();
      }
      return;
    }

    if (ctx.operation === "create") {
      if (rows.some((row: any) => roleIdOf(row.role) !== null)) {
        throw new ForbiddenError(t("permissions:super_admin_only"));
      }
      return;
    }

    // update and delete
    for (const existing of await loadUsers(ctx)) {
      if (await isSuperAdminUser(existing)) {
        throw new ForbiddenError(t("permissions:super_admin_only"));
      }
      if (ctx.operation === "update") {
        const current = roleIdOf(existing?.role);
        if (rows.some((row: any) => roleIdOf(row.role) !== current)) {
          throw new ForbiddenError(t("permissions:super_admin_only"));
        }
      }
    }
  };
  return { beforeCreate: [guard], beforeUpdate: [guard], beforeDelete: [guard] };
}

/**
 * Options for the permissions plugin.
 */
export interface PermissionsPluginOptions {
  /**
   * AdminPermissions role ids whose users bypass every permission check.
   * Ids can be added later (e.g. from a seeder) via {@link PermissionsPlugin.markSuperAdminRole}.
   * As a default, a role whose slug is `admin` is always treated as super admin.
   */
  superAdminRoleIds?: Array<string | number>;
  /**
   * Name of the user entity the `role` relation is attached to. Defaults to `User`.
   */
  userEntityName?: string;
  /**
   * Roles are fixed (an app whose code maps role slugs to powers): on `admin-roles` nobody,
   * super admins included, may create, delete or rename a role (403 `roles_fixed`).
   * Descriptions and permissions can still be edited. Default false.
   */
  fixedRoles?: boolean;
  /**
   * Saving permissions in the editor needs a recent sign-in or confirmation of the super
   * admin (core's `requireFreshAuth`). Default `true`: core's `'permissions.save'` action,
   * which the app tunes or turns off in `auth({ freshAuth: { require: { 'permissions.save':
   * … } } })`. Options (`{ within: '5m', methods: ['totp'] }`) set it here instead; `false`
   * turns it off.
   */
  requireFreshAuth?: boolean | { within?: string | number; methods?: string[] };
}

/** Users already warned about (no role): a line per user, not per request. */
const warnedWithoutRole = new Set<string>();

/**
 * Warn once per user that a signed-in user has no role (so every permission is denied):
 * the denial was silent before (Gamnoid #29).
 */
function warnWithoutRole(user: AuthUser): void {
  const id = String(user.id);
  if (warnedWithoutRole.has(id) || warnedWithoutRole.size >= 1000) return;
  warnedWithoutRole.add(id);
  getLogger().warn(
    `[PermissionsPlugin] Signed-in user ${id} has no role: every resource and page is denied. ` +
      `Give the user a role, or return \`role\` from your user source's serializeUser/extendUser.`,
  );
}

/** Whether the user has a role; warns (once) about a signed-in user without one. */
function hasRole(user: AuthUser | undefined): user is AuthUser & { role: string } {
  if (!user) return false;
  if (user.role === null || user.role === undefined || user.role === "") {
    warnWithoutRole(user);
    return false;
  }
  return true;
}

/** Marks a user source whose serializer the plugin already wrapped. */
const ROLE_ADDED = Symbol.for("kratosjs.permissions.roleAdded");

/** The entity's class name (an `EntitySchema` or a decorated class). */
function entityName(entity: any): string | undefined {
  return entity?.meta?.className ?? entity?.name;
}

/**
 * The widgets endpoint (`POST /:slug/widgets`) answers 403 `widget_denied` instead of an
 * empty `{ widgets: {} }` when the role may see none of the resource's widgets, or when a
 * widget asked for by name (`names`) is one the role may not see (Gamnoid #41).
 */
async function refuseDeniedWidgets(
  widgets: any[] | undefined,
  resourceSlug: string,
  user: AuthUser,
): Promise<void> {
  const request = getRequestContext()?.request as KratosRequest | undefined;
  if (
    !request ||
    String(request.method).toUpperCase() !== "POST" ||
    request.params?.resource !== resourceSlug ||
    !/\/widgets\/?$/.test(request.path ?? "")
  ) {
    return;
  }
  const names = (widgets ?? []).map((widget: any) => widget?.name).filter((name: unknown): name is string => typeof name === "string");
  if (names.length === 0) return;
  const { granted, denied } = grantedWidgets(await getPermissionsForRole(user.role), resourceSlug, names);
  const asked = Array.isArray(request.body?.names)
    ? (request.body.names as unknown[]).filter((name): name is string => typeof name === "string")
    : undefined;
  const refused = asked ? asked.filter((name) => denied.includes(name)) : granted.length === 0 ? denied : [];
  if (refused.length > 0) {
    throw new ForbiddenError(t("permissions:widget_denied"), { code: "widget_denied", details: { widgets: refused } });
  }
}

/**
 * Permissions Plugin
 * Controls access to resources and pages based on user roles.
 * Driver-agnostic: builds the AdminPermissions entity for the active driver
 * and only registers SQL migrations on SQL drivers.
 *
 * On register the plugin attaches a nullable `role` ManyToOne relation
 * (User -> AdminPermissions) to the app's user entity, so users reference a role
 * by id rather than storing a role string.
 */
export class PermissionsPlugin extends Plugin {
  private readonly options: PermissionsPluginOptions;
  /** Resources on the user entity that already carry {@link roleAssignmentHooks}. */
  private readonly guardedUserResources = new Set<unknown>();

  constructor(options: PermissionsPluginOptions = {}) {
    super();
    this.options = options;
  }

  getName(): string {
    return "permissions";
  }

  /**
   * Mark an AdminPermissions role id as a super admin (bypasses every check).
   * Useful from a seeder once the role's generated id is known.
   */
  static markSuperAdminRole(id: string | number): void {
    addSuperAdminRoleId(id);
  }

  async register(panel: Panel): Promise<void> {
    panelInstance = panel;

    if (this.options.superAdminRoleIds) {
      setSuperAdminRoleIds(this.options.superAdminRoleIds);
    }

    const driver = panel.getDriverKind();
    const AdminPermissions = createAdminPermissionsEntity(driver);
    entityInstance = AdminPermissions;

    // The save route's fresh-auth step (core's requireFreshAuth checks its options here)
    const freshAuth = this.freshAuthMiddleware(panel);

    // Register translations
    panel.registerTranslations("permissions", { en, sq });

    panel.registerEntities([AdminPermissions]);
    if (driver === "sql") {
      panel.registerMigrations([Migration20250103000002CreateAdminPermissions]);
    }

    // Attach the `role` relation (User -> AdminPermissions) to the app's user entity, and
    // put the role id on the signed-in user
    const userEntity = this.patchUserEntity(panel, AdminPermissions);
    this.addRoleToUsers(panel, userEntity);
    configureRoleHooks({ fixedRoles: this.options.fixedRoles, userEntity });

    panel.registerCustomField("set-all");
    panel.registerCustomField("toggle-full-access");
    panel.registerCustomField("toggle-all");
    panel.registerCustomBlock("permissions-editor");

    // Register the permissions page
    panel.registerPage(PermissionsPage);

    AdminPermissionsResource.entity = AdminPermissions;
    panel.registerResource(AdminPermissionsResource);

    const denyCapabilities = {
      canCreate: false,
      canEdit: false,
      canDelete: false,
      canView: false,
    };

    // Register metadata filter hook
    panel.registerMetadataFilterHook(
      async (metadata: PanelMetadata, user?: AuthUser) => {
        if (!hasRole(user)) {
          // No user or role - return empty metadata (deny all)
          return {
            ...metadata,
            resources: [],
            pages: [],
          };
        }

        // Super admins see everything
        if (await isSuperAdmin(user)) {
          return metadata;
        }

        const permissions = await getPermissionsForRole(user.role);

        // Filter resources based on permissions (role management: super admins only)
        const filteredResources = metadata.resources.filter((resource) => {
          if (resource.slug === ROLE_RESOURCE_SLUG) return false;
          const resourcePermission = permissions.resources[resource.slug];
          return resourcePermission && resourcePermission.access === true;
        });

        // Filter pages based on permissions
        const filteredPages = metadata.pages.filter((page) => {
          if (page.slug === PERMISSIONS_PAGE_SLUG) return false;
          const pagePermission = permissions.pages[page.slug];
          return pagePermission && pagePermission.access === true;
        });

        return {
          ...metadata,
          resources: filteredResources,
          pages: filteredPages,
        };
      },
    );

    // Register form schema filter hook
    panel.registerFormSchemaFilterHook(
      async (schema: any, resourceSlug: string, user?: AuthUser) => {
        if (!hasRole(user)) {
          // No user or role - return empty schema (deny all)
          return {
            ...schema,
            components: [],
          };
        }

        return await filterFormSchema(schema, user, resourceSlug);
      },
    );

    // Register table schema filter hook
    panel.registerTableSchemaFilterHook(
      async (schema: any, resourceSlug: string, user?: AuthUser) => {
        if (!hasRole(user)) {
          // No user or role - return empty schema (deny all)
          return {
            ...schema,
            columns: [],
            actions: [],
            bulkActions: [],
            headerActions: [],
            widgets: [],
          };
        }

        if (!(await isSuperAdmin(user))) {
          await refuseDeniedWidgets(schema?.widgets, resourceSlug, user);
        }
        return await filterTableSchema(schema, user, resourceSlug);
      },
    );

    // Register page blocks filter hook
    panel.registerPageBlocksFilterHook(
      async (blocks: any[], pageSlug: string, user?: AuthUser) => {
        if (!hasRole(user)) {
          // No user or role - return empty blocks (deny all)
          return [];
        }

        return await filterPageBlocks(blocks, user, pageSlug);
      },
    );

    // Register page access check hook
    panel.registerPageAccessCheckHook(
      async (pageSlug: string, user?: AuthUser) => {
        if (!hasRole(user)) {
          return false;
        }

        return await hasPageAccess(user, pageSlug);
      },
    );

    // Register data filter hook ('action' records with the action's name, 'export' rows)
    panel.registerDataFilterHook(
      async (
        records: any[],
        resourceSlug: string,
        operation: DataOperation,
        user?: AuthUser,
        details?: DataFilterDetails,
      ) => {
        if (!hasRole(user)) {
          // No user or role - return empty array (deny all)
          return [];
        }

        // Pass panel instance to filterRecords so it can access form schema
        return await filterRecords(
          records,
          resourceSlug,
          operation,
          user,
          panel,
          details,
        );
      },
    );

    // Register capabilities filter hook to override canCreate/canEdit/canDelete/canView based on permissions
    panel.registerCapabilitiesFilterHook(
      async (
        capabilities: {
          canCreate: boolean;
          canEdit: boolean;
          canDelete: boolean;
          canView: boolean;
        },
        resourceSlug: string,
        user?: AuthUser,
      ) => {
        if (!hasRole(user)) {
          // No user or role - deny all capabilities
          return denyCapabilities;
        }

        // Super admins keep all capabilities (respect resource-level flags); fixed roles
        // are neither created nor deleted, by anyone
        if (await isSuperAdmin(user)) {
          if (resourceSlug === ROLE_RESOURCE_SLUG && this.options.fixedRoles) {
            return { ...capabilities, canCreate: false, canDelete: false };
          }
          return capabilities;
        }

        // Roles are managed by super admins only (see ROLE_RESOURCE_SLUG)
        if (resourceSlug === ROLE_RESOURCE_SLUG) {
          return denyCapabilities;
        }

        // Check permissions for this role
        const permissions = await getPermissionsForRole(user.role);
        const resourcePermission = permissions.resources[resourceSlug];

        // If no permissions exist or resource access is denied, deny all capabilities
        if (!resourcePermission || !resourcePermission.access) {
          return denyCapabilities;
        }

        // Override capabilities based on permissions (but respect resource-level flags)
        // If resource-level flag is false, permission can't enable it
        return {
          canCreate:
            capabilities.canCreate && resourcePermission.create === true,
          canEdit: capabilities.canEdit && resourcePermission.update === true,
          canDelete:
            capabilities.canDelete && resourcePermission.delete === true,
          canView: capabilities.canView && resourcePermission.read === true,
        };
      },
    );

    // Register action access check hook to authorize custom/bulk/header action and export execution.
    // Per-action permission (same map the table-schema filter uses to hide buttons): hiding is not enough.
    // Exports (and actions that export) follow the resource's `export` grant.
    panel.registerActionAccessCheckHook(
      async (actionName: string, resourceSlug: string, user?: AuthUser) => {
        if (!hasRole(user)) return false;
        return canRunAction(user, resourceSlug, actionName);
      },
    );

    // These are admin API endpoints, not public pages: `adminRoute` prepends the
    // panel's base path (the client calls `${apiBaseUrl}/permissions/*`) and requires
    // auth. Without it, `route()` would register them bare, public, and top-level —
    // exposing the permission structure and, worse, letting anyone POST /save.
    // Signed in is not enough either: only super admins manage roles.
    panel.route(
      "get",
      "/permissions/data",
      adminRoute(panel),
      superAdminOnly,
      async (req: KratosRequest, res: KratosReply) => {
        // Attach panel to request for controller
        req.panel = panel;
        await getPermissions(req, res);
      },
    );

    panel.route(
      "post",
      "/permissions/save",
      adminRoute(panel),
      superAdminOnly,
      ...freshAuth,
      async (req: KratosRequest, res: KratosReply) => {
        // Attach panel to request for controller
        req.panel = panel;
        await savePermissions(req, res);
      },
    );

    panel.route(
      "get",
      "/permissions/roles",
      adminRoute(panel),
      superAdminOnly,
      async (req: KratosRequest, res: KratosReply) => {
        // Attach panel to request for controller
        req.panel = panel;
        await getAllRoles(req, res);
      },
    );

    panel.route(
      "get",
      "/permissions/structure",
      adminRoute(panel),
      superAdminOnly,
      async (req: KratosRequest, res: KratosReply) => {
        req.panel = panel;
        await getStructure(req, res);
      },
    );
  }

  /**
   * The save route's fresh-auth step (core's `requireFreshAuth`), or none when the option
   * is `false`. By default the action name `'permissions.save'`, so the app's
   * `auth({ freshAuth })` settings for it apply.
   */
  /**
   * The fresh-auth check of a role change on the user resource: the editor save's setting
   * (`requireFreshAuth`, by default core's `'permissions.save'`). None when it is off; a write
   * outside a request (the app's own code) is not checked.
   */
  private confirmRoleChange(panel: Panel): (() => Promise<void>) | undefined {
    const option = this.options.requireFreshAuth ?? true;
    if (option === false) return undefined;
    return async () => {
      const req = getRequestContext()?.request as KratosRequest | undefined;
      const auth = panel.getAuthService?.();
      if (!req || !auth) return;
      await auth.assertFreshAuth(req, option === true ? "permissions.save" : option);
    };
  }

  private freshAuthMiddleware(panel: Panel): KratosMiddleware[] {
    const option = this.options.requireFreshAuth ?? true;
    if (option === false) return [];
    return [requireFreshAuth(panel, option === true ? "permissions.save" : option)];
  }

  /**
   * Put the role id on the signed-in user (Gamnoid #29): the serializer of every auth user
   * source that loads the user entity is wrapped to add `role` (the relation's id) when the
   * app's `serializeUser`/`extendUser` did not set one. Other sources are left alone: their
   * users need `role` from the app.
   */
  private addRoleToUsers(panel: Panel, userEntity: any): void {
    let auth: any;
    try {
      auth = panel.auth();
    } catch {
      getLogger().warn(
        "[PermissionsPlugin] The panel has no auth: no user has a role, so every resource and page is denied.",
      );
      return;
    }
    if (!auth) return;
    const names = new Set<string>();
    for (const guard of auth.getGuardNames?.() ?? []) {
      const users = auth.getGuard(guard)?.users;
      if (users) names.add(users);
    }
    const userEntityName = this.options.userEntityName ?? "User";
    for (const name of names) {
      const source = auth.getUserSource(name);
      if (!source || source[ROLE_ADDED]) continue;
      const holdsUsers =
        !source.foundIsSerialized &&
        source.entity !== undefined &&
        (source.entity === userEntity || entityName(source.entity) === userEntityName);
      if (!holdsUsers) {
        getLogger().warn(
          `[PermissionsPlugin] The user source "${name}" does not load the ${userEntityName} entity: ` +
            `return \`role\` (the role id) from its users yourself, or they are denied everything.`,
        );
        continue;
      }
      const serialize = source.serialize.bind(source);
      source.serialize = async (raw: any) => {
        const user = await serialize(raw);
        if (user && user.role !== null && user.role !== undefined && user.role !== "") return user;
        const roleId = roleIdOf(raw?.role);
        return roleId === null ? user : { ...user, role: roleId };
      };
      source[ROLE_ADDED] = true;
    }
  }

  /**
   * Attach a nullable `role` ManyToOne relation (User -> AdminPermissions) to the
   * app's user entity, so users reference a role by id. Runs during register(),
   * before the ORM is initialized, by locating the user entity on the registered
   * resources, else on the auth user sources (`entityUsers({ entity })`). No-op (with a
   * warning) if the user entity cannot be found. Returns the user entity.
   */
  private patchUserEntity(
    panel: Panel,
    adminPermissions: EntitySchema<IAdminPermissions>,
  ): any | undefined {
    const userEntityName = this.options.userEntityName ?? "User";

    const userEntity = this.guardUserResources(panel) ?? this.userEntityFromAuth(panel, userEntityName);

    if (!userEntity) {
      getLogger().warn(
        `[PermissionsPlugin] Could not find a '${userEntityName}' entity to attach the role relation. ` +
          `Register the user's resource (or entityUsers({ entity })) before the permissions plugin, or pass { userEntityName }.`,
      );
      return undefined;
    }

    // Avoid double-patching (e.g. multiple panels / hot reload)
    if (userEntity.__kratosRolePatched || userEntity.meta?.properties?.role) {
      return userEntity;
    }

    // Note: addProperty(name, type, options) takes the relation target via `type`
    // (or `options.entity`); the target goes in options here, type stays undefined.
    userEntity.addProperty("role", undefined, {
      kind: "m:1",
      entity: () => adminPermissions,
      nullable: true,
    });
    userEntity.__kratosRolePatched = true;
    return userEntity;
  }

  /** The user entity of an auth user source (`entityUsers({ entity })`), by name. */
  private userEntityFromAuth(panel: Panel, userEntityName: string): any | undefined {
    try {
      const auth: any = panel.auth();
      if (!auth) return undefined;
      for (const guard of auth.getGuardNames?.() ?? []) {
        const source = auth.getUserSource(auth.getGuard(guard)?.users);
        if (source?.entity && entityName(source.entity) === userEntityName) return source.entity;
      }
    } catch {
      // No auth: nothing to find
    }
    return undefined;
  }

  /**
   * Attach {@link roleAssignmentHooks} to every resource on the user entity that doesn't
   * have them yet, and return the user entity (when one is registered). Runs at register
   * and again at boot: a plugin registered after this one may add a resource on the user
   * entity, and it must not be able to set roles unguarded.
   */
  private guardUserResources(panel: Panel): any | undefined {
    const userEntityName = this.options.userEntityName ?? "User";
    let userEntity: any | undefined;
    for (const registered of panel.getResources().values()) {
      const entity = (registered.resourceClass as any).entity;
      const name = entity?.name ?? entity?.meta?.className;
      if (!entity || name !== userEntityName) continue;
      userEntity ??= entity;
      if (this.guardedUserResources.has(registered.resourceClass)) continue;
      this.guardedUserResources.add(registered.resourceClass);
      // Every resource on the user entity: only super admins may assign roles
      panel.registerResourceHooks(registered.resourceClass, roleAssignmentHooks(entity, this.confirmRoleChange(panel)));
    }
    return userEntity;
  }

  /**
   * After every plugin registered (the ORM is up): guard the user resources registered
   * after this plugin, e.g. by a plugin later in `panel.plugins([...])`.
   */
  boot(_em: unknown, panel: Panel): void {
    this.guardUserResources(panel);
  }

  /**
   * Get the panel instance (for use in PermissionsPage)
   */
  static getPanel(): Panel | null {
    return panelInstance;
  }

  /**
   * Get the driver-specific AdminPermissions entity (registered during register()).
   */
  static getEntity(): EntitySchema<IAdminPermissions> {
    if (!entityInstance) {
      throw new Error("PermissionsPlugin is not registered");
    }
    return entityInstance;
  }
}

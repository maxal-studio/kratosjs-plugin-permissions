import {
  BadRequestError,
  NotFoundError,
  sendError,
  t,
  type KratosRequest,
  type KratosReply,
} from "@maxal_studio/kratosjs";
import { IAdminPermissions } from "./entities/AdminPermissions";
import { getPermissionsEntity } from "./db";
import { isSuperAdminRole, ROLE_RESOURCE_SLUG } from "./permissionsHelper";
import { EDITOR_PERMISSIONS } from "./adminPermissionsHooks";

/** The editor page's URL for a role (the role encoded). */
export function editorUrl(role: string): string {
  return `/page/permissions?role=${encodeURIComponent(role)}`;
}

function denormalizePermissions(permissions: any): any {
  if (!permissions || typeof permissions !== "object") {
    return permissions;
  }

  const denormalized: any = { ...permissions };

  if (denormalized.resources && typeof denormalized.resources === "object") {
    denormalized.resources = Object.entries(denormalized.resources).reduce(
      (acc, [resourceSlug, resourcePerm]: [string, any]) => {
        if (resourcePerm && typeof resourcePerm === "object") {
          const denormalizedResource: any = { ...resourcePerm };

          if (Array.isArray(denormalizedResource.widgets)) {
            const widgetsObj: Record<string, boolean> = {};
            denormalizedResource.widgets.forEach((name: string) => {
              widgetsObj[name] = true;
            });
            denormalizedResource.widgets = widgetsObj;
          }

          if (Array.isArray(denormalizedResource.actions)) {
            const actionsObj: Record<string, boolean> = {};
            denormalizedResource.actions.forEach((name: string) => {
              actionsObj[name] = true;
            });
            denormalizedResource.actions = actionsObj;
          }

          if (Array.isArray(denormalizedResource.tabs)) {
            const tabsObj: Record<string, boolean> = {};
            denormalizedResource.tabs.forEach((name: string) => {
              tabsObj[name] = true;
            });
            denormalizedResource.tabs = tabsObj;
          }

          acc[resourceSlug] = denormalizedResource;
        } else {
          acc[resourceSlug] = resourcePerm;
        }
        return acc;
      },
      {} as any,
    );
  }

  if (denormalized.pages && typeof denormalized.pages === "object") {
    denormalized.pages = Object.entries(denormalized.pages).reduce(
      (acc, [pageSlug, pagePerm]: [string, any]) => {
        if (pagePerm && typeof pagePerm === "object") {
          const denormalizedPage: any = { ...pagePerm };
          if (Array.isArray(denormalizedPage.blocks)) {
            const blocksObj: Record<string, boolean> = {};
            denormalizedPage.blocks.forEach((name: string) => {
              blocksObj[name] = true;
            });
            denormalizedPage.blocks = blocksObj;
          }
          acc[pageSlug] = denormalizedPage;
        } else {
          acc[pageSlug] = pagePerm;
        }
        return acc;
      },
      {} as any,
    );
  }

  return denormalized;
}

export async function getPermissions(
  req: KratosRequest,
  res: KratosReply,
): Promise<void> {
  try {
    const em = req.panel!.getEm();
    const role = (req.query.role as string) || "editor";
    const permissions = await em.findOne<IAdminPermissions>(
      getPermissionsEntity(),
      { role } as any,
    );

    if (permissions) {
      res.json(
        denormalizePermissions({
          role: permissions.role,
          resources: permissions.resources || {},
          pages: permissions.pages || {},
        }),
      );
    } else {
      res.json({ role, resources: {}, pages: {} });
    }
  } catch (error: any) {
    // Logged by the panel; the client gets a generic message and the request id
    sendError(res, error, req);
  }
}

function normalizePermissions(permissions: any): any {
  if (!permissions || typeof permissions !== "object") {
    return permissions;
  }

  const normalized: any = { ...permissions };

  if (normalized.resources && typeof normalized.resources === "object") {
    normalized.resources = Object.entries(normalized.resources).reduce(
      (acc, [resourceSlug, resourcePerm]: [string, any]) => {
        if (resourcePerm && typeof resourcePerm === "object") {
          const normalizedResource: any = { ...resourcePerm };

          for (const key of ["widgets", "actions", "tabs"] as const) {
            if (
              normalizedResource[key] &&
              typeof normalizedResource[key] === "object" &&
              !Array.isArray(normalizedResource[key])
            ) {
              normalizedResource[key] = Object.entries(normalizedResource[key])
                .filter(([_, value]) => value === true)
                .map(([name]) => name);
            }
          }

          acc[resourceSlug] = normalizedResource;
        } else {
          acc[resourceSlug] = resourcePerm;
        }
        return acc;
      },
      {} as any,
    );
  }

  return normalized;
}

/**
 * `POST /permissions/save?role=<slug>` (super admins): save a role's permissions through the
 * `admin-roles` resource's update, so its hooks run (an app's audit, step-up, ending the
 * role's sessions; the plugin's own slug rules). Refuses a body role other than the query's
 * (400 `role_mismatch`), an unknown role (404 `role_not_found`: roles are created on the
 * roles resource, not here) and a super admin role (400 `super_admin_role`: it has every
 * permission). Without `?role=` it answers a redirect to the editor for the body's role.
 */
export async function savePermissions(
  req: KratosRequest,
  res: KratosReply,
): Promise<void> {
  try {
    const panel = req.panel!;
    const em = panel.getEm();
    const { role, resources, pages } = req.body ?? {};
    const roleFromQuery = req.query.role as string | undefined;

    if (!role || typeof role !== "string") {
      sendError(res, new BadRequestError(t("permissions:errors.role_required"), { code: "role_required" }), req);
      return;
    }

    if (!roleFromQuery) {
      res.redirectTo(editorUrl(role), {
        message: "Role selected successfully",
      });
      return;
    }

    if (role !== roleFromQuery) {
      sendError(res, new BadRequestError(t("permissions:errors.role_mismatch"), { code: "role_mismatch" }), req);
      return;
    }

    const AdminPermissions = getPermissionsEntity();
    const record = await em.findOne<IAdminPermissions>(AdminPermissions, { role } as any);
    if (!record) {
      sendError(res, new NotFoundError(t("permissions:errors.role_not_found"), { code: "role_not_found" }), req);
      return;
    }
    if (isSuperAdminRole(record)) {
      sendError(res, new BadRequestError(t("permissions:errors.super_admin_role_full"), { code: "super_admin_role" }), req);
      return;
    }

    const normalizedPermissions = normalizePermissions({ resources, pages });
    const registered = panel.getResources().get(ROLE_RESOURCE_SLUG);
    if (!registered) throw new Error(`[PermissionsPlugin] The ${ROLE_RESOURCE_SLUG} resource is not registered`);
    const result = await panel.createResourceInstance(registered).update(record.id, {
      [EDITOR_PERMISSIONS]: {
        resources: normalizedPermissions.resources || {},
        pages: normalizedPermissions.pages || {},
      },
    });
    const saved: any = result.data ?? record;

    res.json(
      denormalizePermissions({
        role: saved.role,
        resources: saved.resources || {},
        pages: saved.pages || {},
      }),
    );
  } catch (error: any) {
    // Logged by the panel; the client gets a generic message and the request id
    sendError(res, error, req);
  }
}

export async function getAllRoles(
  req: KratosRequest,
  res: KratosReply,
): Promise<void> {
  try {
    const em = req.panel!.getEm();
    const permissions = await em.find<IAdminPermissions>(
      getPermissionsEntity(),
      {},
    );

    res.json(
      permissions
        .filter((p: IAdminPermissions) => !isSuperAdminRole(p))
        .map((p: IAdminPermissions) => ({
          role: p.role,
          name: p.name || p.role,
          description: p.description || "",
        })),
    );
  } catch (error: any) {
    // Logged by the panel; the client gets a generic message and the request id
    sendError(res, error, req);
  }
}

export async function getStructure(
  req: KratosRequest,
  res: KratosReply,
): Promise<void> {
  try {
    const { getPanelStructureData } = await import("./structureHelper");
    const structure = await getPanelStructureData(req.panel!);
    res.json(structure);
  } catch (error: any) {
    // Logged by the panel; the client gets a generic message and the request id
    sendError(res, error, req);
  }
}

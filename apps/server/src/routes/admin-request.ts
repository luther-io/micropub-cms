import type { Context, MiddlewareHandler } from "hono";
import {
  createAdminCsrfToken,
  requireAdminCsrf,
  requireAdminSession,
  wantsJsonResponse,
} from "../auth/session";
import { getAppConfig, getAppRepos, type AppEnv } from "../context";
import { renderErrorPage } from "../ui";

/** Props every signed-in admin page needs, whatever it shows. */
export async function adminPageProps(c: Context<AppEnv>) {
  const user = c.get("sessionUser");
  return {
    csrfToken: await createAdminCsrfToken(user.id, getAppConfig(c)),
    showSettings: user.role === "super_admin",
  };
}

/** Answer a failed admin request as JSON or as an error page, whichever the caller wants. */
export async function adminError(
  c: Context<AppEnv>,
  options: {
    status: 400 | 404 | 409;
    isJsonBody?: boolean;
    error: string;
    message?: string;
    heading: string;
    backHref: string;
    backLabel: string;
  },
): Promise<Response> {
  if (wantsJsonResponse(c, options.isJsonBody ?? false)) {
    return c.json(
      options.message
        ? { error: options.error, error_description: options.message }
        : { error: options.error },
      options.status,
    );
  }
  return c.html(
    renderErrorPage({
      heading: options.heading,
      message: options.message ?? "That item does not exist or belongs to another account.",
      backHref: options.backHref,
      backLabel: options.backLabel,
      showNav: true,
      csrfToken: await createAdminCsrfToken(c.get("sessionUser").id, getAppConfig(c)),
    }),
    options.status,
  );
}

export function siteNotFound(c: Context<AppEnv>) {
  return adminError(c, {
    status: 404,
    error: "not_found",
    heading: "Site not found",
    backHref: "/admin/sites",
    backLabel: "Back to sites",
  });
}

/**
 * Whether a write was made for a different Site that previously held this handle.
 * Forms must name their Site; JSON and body-less requests may omit it.
 */
async function isStaleSiteRequest(c: Context<AppEnv>, siteId: string): Promise<boolean> {
  const contentType = (c.req.header("Content-Type") ?? "").toLowerCase();
  const isForm =
    contentType.includes("application/x-www-form-urlencoded") ||
    contentType.includes("multipart/form-data");
  let body: Record<string, unknown> | null = null;
  if (isForm) body = await c.req.parseBody();
  else if (contentType.includes("application/json")) {
    body = await c.req.json<Record<string, unknown> | null>().catch(() => null);
  }
  const submitted = body?.site_id === undefined ? body?.siteId : body.site_id;
  return submitted === undefined ? isForm : String(submitted) !== siteId;
}

const isRead = (c: Context) => c.req.method === "GET" || c.req.method === "HEAD";

const requireCsrfForWrites: MiddlewareHandler<AppEnv> = (c, next) =>
  isRead(c) ? next() : requireAdminCsrf(c, next);

const requireOwnedSite: MiddlewareHandler<AppEnv> = async (c, next) => {
  const site = await getAppRepos(c).sites.findByHandle(c.req.param("handle") ?? "");
  if (!site || site.userId !== c.get("sessionUser").id) return siteNotFound(c);
  if (!isRead(c) && (await isStaleSiteRequest(c, site.id))) {
    return adminError(c, {
      status: 409,
      error: "conflict",
      message: "This Site has changed. Reload and try again.",
      heading: "Site changed",
      backHref: "/admin/sites",
      backLabel: "Back to sites",
    });
  }
  c.set("site", site);
  return next();
};

/**
 * Guards every `/admin/sites/:handle/*` route: signed in, CSRF-checked for writes, and
 * acting on a Site the User owns. Handlers read that Site with `c.get("site")`.
 */
export const siteGuard = [requireAdminSession, requireCsrfForWrites, requireOwnedSite] as const;

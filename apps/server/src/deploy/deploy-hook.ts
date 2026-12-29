import { assertSafeDeployWebhookUrl } from "../http-url";

export type DeployHookEvent =
  | "post.created"
  | "post.updated"
  | "post.published"
  | "post.unpublished"
  | "post.deleted"
  | "post.undeleted"
  | "media.updated"
  | "media.deleted";

export interface DeployHookTrigger {
  siteId: string;
  siteUrl: string;
  deployWebhookUrl: string;
  event: DeployHookEvent;
  /** Absent for events that are not about one Post. */
  postUrl?: string;
}

export interface DeployHookNotifier {
  notify(trigger: DeployHookTrigger): Promise<void>;
}

export interface HttpDeployHookNotifierOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  logger?: Pick<Console, "warn">;
}

const DEFAULT_TIMEOUT_MS = 10_000;

/** Send non-blocking HTTPS POST deploy hooks without leaking secret webhook URLs or response bodies. */
export class HttpDeployHookNotifier implements DeployHookNotifier {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;
  private readonly logger: Pick<Console, "warn">;

  constructor(options: HttpDeployHookNotifierOptions = {}) {
    this.fetchFn = options.fetchFn ?? ((...args) => globalThis.fetch(...args));
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.logger = options.logger ?? console;
  }

  async notify(trigger: DeployHookTrigger): Promise<void> {
    let safeUrl: URL;
    try {
      safeUrl = assertSafeDeployWebhookUrl(trigger.deployWebhookUrl);
    } catch {
      this.logger.warn("Skipping unsafe deploy webhook URL", {
        siteId: trigger.siteId,
        event: trigger.event,
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await this.fetchFn(safeUrl.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "micropub-cms/1.0",
        },
        body: JSON.stringify({
          event: trigger.event,
          site_url: trigger.siteUrl,
          post_url: trigger.postUrl,
          timestamp: new Date().toISOString(),
        }),
        redirect: "manual",
        signal: controller.signal,
      });

      try {
        if (response.status < 200 || response.status >= 300) {
          this.logger.warn("Deploy hook failed", {
            siteId: trigger.siteId,
            event: trigger.event,
            host: safeUrl.host,
            status: response.status,
          });
        }
      } finally {
        await response.body?.cancel().catch(() => {});
      }
    } catch (error) {
      this.logger.warn("Deploy hook error", {
        siteId: trigger.siteId,
        event: trigger.event,
        host: safeUrl.host,
        error: error instanceof Error ? error.name : "UnknownError",
      });
    } finally {
      clearTimeout(timer);
    }
  }
}

import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app";
import { HttpDeployHookNotifier, type DeployHookTrigger } from "../src/deploy/deploy-hook";
import type { Bindings } from "../src/env";
import { createMockGitHubClient, loginViaMockGitHub, resetDb } from "./helpers";

const testEnv = env as unknown as Bindings;

function createCapturingCtx(): { ctx: ExecutionContext; flush: () => Promise<void> } {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(Promise.resolve(promise));
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    async flush() {
      await Promise.all(pending.splice(0));
    },
  };
}

describe("server/ISC-17: per-site deploy webhook triggers and SSRF hardening", () => {
  beforeEach(async () => {
    await resetDb(testEnv.DB);
  });

  it("server/ISC-17: fires deploy_webhook_url only on publicly visible post mutations across sites", async () => {
    const triggers: DeployHookTrigger[] = [];
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({
      githubClient,
      deployHook: {
        async notify(trigger) {
          triggers.push(trigger);
        },
      },
    });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const createSite = async (name: string, siteUrl: string, deployWebhookUrl?: string) => {
      const res = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            name,
            site_url: siteUrl,
            ...(deployWebhookUrl ? { deploy_webhook_url: deployWebhookUrl } : {}),
          }),
        }),
        testEnv,
      );
      expect(res.status).toBe(201);
      return ((await res.json()) as { site: { id: string; slug: string; siteUrl: string } }).site;
    };

    const hookSite = await createSite(
      "Hook Blog",
      "https://blog.example.com",
      "https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/secret-a",
    );
    const quietSite = await createSite("Quiet Notes", "https://notes.example.com");

    const mintToken = async (name: string, siteId: string) => {
      const tokenRes = await app.fetch(
        new Request("http://localhost:8787/admin/tokens", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            name,
            scopes: "create update delete media read draft",
            site_id: siteId,
          }),
        }),
        testEnv,
      );
      return ((await tokenRes.json()) as { token: string }).token;
    };
    const token = await mintToken("OutPost Hook", hookSite.id);
    const quietToken = await mintToken("OutPost Quiet", quietSite.id);

    // 1. Publishing a non-draft post fires post.created via ctx.waitUntil
    const exec1 = createCapturingCtx();
    const pubCreate = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: { name: ["Launch"], content: ["Hello world"] },
        }),
      }),
      testEnv,
      exec1.ctx,
    );
    expect(pubCreate.status).toBe(201);
    const pubUrl = pubCreate.headers.get("location")!;
    await exec1.flush();
    expect(triggers).toEqual([
      {
        siteId: hookSite.id,
        siteUrl: "https://blog.example.com",
        deployWebhookUrl:
          "https://api.cloudflare.com/client/v4/pages/webhooks/deploy_hooks/secret-a",
        event: "post.created",
        postUrl: pubUrl,
      },
    ]);

    // 2. Updating a published post fires post.updated
    const exec2 = createCapturingCtx();
    const pubEdit = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: pubUrl,
          replace: { content: ["Updated published body"] },
        }),
      }),
      testEnv,
      exec2.ctx,
    );
    expect(pubEdit.status).toBe(200);
    await exec2.flush();
    expect(triggers).toHaveLength(2);
    expect(triggers[1]?.event).toBe("post.updated");

    // 2b. Re-saving identical content or an empty replace on a published post does NOT fire webhook
    for (const replace of [{ content: ["Updated published body"] }, {}]) {
      const execNoop = createCapturingCtx();
      const noopEdit = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ action: "update", url: pubUrl, replace }),
        }),
        testEnv,
        execNoop.ctx,
      );
      expect(noopEdit.status).toBe(200);
      await execNoop.flush();
      expect(triggers).toHaveLength(2);
    }

    // 3. Published -> draft unpublishes and fires post.unpublished
    const exec3 = createCapturingCtx();
    const unpublishRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: pubUrl,
          replace: { "post-status": ["draft"] },
        }),
      }),
      testEnv,
      exec3.ctx,
    );
    expect(unpublishRes.status).toBe(200);
    await exec3.flush();
    expect(triggers).toHaveLength(3);
    expect(triggers[2]?.event).toBe("post.unpublished");

    // 4. Draft -> draft edit does NOT fire webhook
    const exec4 = createCapturingCtx();
    const draftEdit = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: pubUrl,
          replace: { content: ["Still a draft"] },
        }),
      }),
      testEnv,
      exec4.ctx,
    );
    expect(draftEdit.status).toBe(200);
    await exec4.flush();
    expect(triggers).toHaveLength(3);

    // 5. Draft -> published transition fires post.published
    const exec5 = createCapturingCtx();
    const publishRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update",
          url: pubUrl,
          replace: { "post-status": ["published"] },
        }),
      }),
      testEnv,
      exec5.ctx,
    );
    expect(publishRes.status).toBe(200);
    await exec5.flush();
    expect(triggers).toHaveLength(4);
    expect(triggers[3]?.event).toBe("post.published");

    // 6. Soft-delete published fires post.deleted; undelete fires post.undeleted; second undelete is a no-op
    const exec6 = createCapturingCtx();
    expect(
      (
        await app.fetch(
          new Request("http://localhost:8787/micropub", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "delete", url: pubUrl }),
          }),
          testEnv,
          exec6.ctx,
        )
      ).status,
    ).toBe(200);
    await exec6.flush();
    expect(triggers).toHaveLength(5);
    expect(triggers[4]?.event).toBe("post.deleted");

    const exec7 = createCapturingCtx();
    expect(
      (
        await app.fetch(
          new Request("http://localhost:8787/micropub", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "undelete", url: pubUrl }),
          }),
          testEnv,
          exec7.ctx,
        )
      ).status,
    ).toBe(200);
    await exec7.flush();
    expect(triggers).toHaveLength(6);
    expect(triggers[5]?.event).toBe("post.undeleted");

    const exec8 = createCapturingCtx();
    expect(
      (
        await app.fetch(
          new Request("http://localhost:8787/micropub", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify({ action: "undelete", url: pubUrl }),
          }),
          testEnv,
          exec8.ctx,
        )
      ).status,
    ).toBe(200);
    await exec8.flush();
    expect(triggers).toHaveLength(6);

    // 7. Draft-only create, delete, and undelete do NOT fire webhook
    const exec9 = createCapturingCtx();
    const draftCreate = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: { content: ["Private draft"], "post-status": ["draft"] },
        }),
      }),
      testEnv,
      exec9.ctx,
    );
    expect(draftCreate.status).toBe(201);
    const draftUrl = draftCreate.headers.get("location")!;
    await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", url: draftUrl }),
      }),
      testEnv,
      exec9.ctx,
    );
    await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ action: "undelete", url: draftUrl }),
      }),
      testEnv,
      exec9.ctx,
    );
    await exec9.flush();
    expect(triggers).toHaveLength(6);

    // 8. Site with no deploy_webhook_url never triggers webhook
    const exec10 = createCapturingCtx();
    const quietCreate = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${quietToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          "mp-destination": `http://localhost:8787/destinations/${quietSite.id}`,
          properties: { content: ["No webhook site"] },
        }),
      }),
      testEnv,
      exec10.ctx,
    );
    expect(quietCreate.status).toBe(201);
    await exec10.flush();
    expect(triggers).toHaveLength(6);

    // 9. Calling app.fetch without an ExecutionContext still succeeds cleanly
    const noCtxRes = await app.fetch(
      new Request("http://localhost:8787/micropub", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          type: ["h-entry"],
          properties: { content: ["Without explicit ExecutionContext"] },
        }),
      }),
      testEnv,
    );
    expect(noCtxRes.status).toBe(201);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(triggers).toHaveLength(7);
    expect(triggers[6]?.event).toBe("post.created");
  });

  it("server/ISC-17: logs a rejected notifier and lets a site with a legacy webhook URL still be edited", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({
      githubClient,
      deployHook: {
        async notify() {
          throw new TypeError("notifier exploded");
        },
      },
    });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");
    const adminHeaders = {
      Cookie: cookieHeader,
      "X-CSRF-Token": csrfToken,
      "Content-Type": "application/json",
      Accept: "application/json",
    };

    const siteRes = await app.fetch(
      new Request("http://localhost:8787/admin/sites", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({
          name: "Legacy Blog",
          site_url: "https://blog.example.com",
          deploy_webhook_url: "https://hooks.example.com/deploy/secret-a",
        }),
      }),
      testEnv,
    );
    expect(siteRes.status).toBe(201);
    const { site } = (await siteRes.json()) as { site: { id: string; slug: string } };

    const tokenRes = await app.fetch(
      new Request("http://localhost:8787/admin/tokens", {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ name: "OutPost", scopes: "create", site_id: site.id }),
      }),
      testEnv,
    );
    const { token } = (await tokenRes.json()) as { token: string };

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const exec = createCapturingCtx();
      const createRes = await app.fetch(
        new Request("http://localhost:8787/micropub", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ type: ["h-entry"], properties: { content: ["Hello"] } }),
        }),
        testEnv,
        exec.ctx,
      );
      expect(createRes.status).toBe(201);
      await exec.flush();
      expect(warnSpy).toHaveBeenCalledWith("Deploy hook notifier rejected", {
        siteId: site.id,
        event: "post.created",
        error: "TypeError",
      });
    } finally {
      warnSpy.mockRestore();
    }

    // A row stored before the HTTPS-only rule keeps its URL when the edit form resubmits it unchanged.
    const legacyUrl = "http://localhost:9000/hook";
    await testEnv.DB.prepare("UPDATE sites SET deploy_webhook_url = ? WHERE id = ?")
      .bind(legacyUrl, site.id)
      .run();

    const renameRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ name: "Renamed Blog", deploy_webhook_url: legacyUrl }),
      }),
      testEnv,
    );
    expect(renameRes.status).toBe(200);
    const row = await testEnv.DB.prepare("SELECT name, deploy_webhook_url FROM sites WHERE id = ?")
      .bind(site.id)
      .first<{ name: string; deploy_webhook_url: string }>();
    expect(row).toEqual({ name: "Renamed Blog", deploy_webhook_url: legacyUrl });

    const changeRes = await app.fetch(
      new Request(`http://localhost:8787/admin/sites/${site.slug}/`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ deploy_webhook_url: "http://localhost:9001/hook" }),
      }),
      testEnv,
    );
    expect(changeRes.status).toBe(400);
  });

  it("server/ISC-17: HttpDeployHookNotifier uses manual redirects, cancels response bodies, enforces timeout, and never leaks secret paths in logs", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    let bodyCanceled = false;

    const okNotifier = new HttpDeployHookNotifier({
      fetchFn: async (input, init) => {
        capturedUrl =
          typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        capturedInit = init;
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode("ok"));
          },
          cancel() {
            bodyCanceled = true;
          },
        });
        return new Response(stream, { status: 202 });
      },
    });

    await okNotifier.notify({
      siteId: "site-1",
      siteUrl: "https://blog.example.com",
      deployWebhookUrl: "https://api.cloudflare.com/hooks/super-secret-token",
      event: "post.created",
      postUrl: "https://blog.example.com/notes/hello/",
    });

    expect(capturedUrl).toBe("https://api.cloudflare.com/hooks/super-secret-token");
    expect(capturedInit?.method).toBe("POST");
    expect(capturedInit?.redirect).toBe("manual");
    expect(capturedInit?.signal).toBeInstanceOf(AbortSignal);
    expect(bodyCanceled).toBe(true);
    const parsedBody = JSON.parse(String(capturedInit?.body)) as Record<string, unknown>;
    expect(parsedBody).toMatchObject({
      event: "post.created",
      site_url: "https://blog.example.com",
      post_url: "https://blog.example.com/notes/hello/",
    });

    // Non-2xx, 302 redirect, network error, and timeout never throw and never log the secret path
    const warnings: Array<{ message: string; meta: unknown }> = [];
    const logger = {
      warn(message: unknown, meta?: unknown) {
        warnings.push({ message: String(message), meta });
      },
    };

    const failStatuses = [500, 302];
    for (const status of failStatuses) {
      const notifier = new HttpDeployHookNotifier({
        logger,
        fetchFn: async () => new Response("err", { status }),
      });
      await expect(
        notifier.notify({
          siteId: "site-1",
          siteUrl: "https://blog.example.com",
          deployWebhookUrl: "https://api.cloudflare.com/hooks/very-secret-token?sig=xyz",
          event: "post.updated",
          postUrl: "https://blog.example.com/notes/hello/",
        }),
      ).resolves.toBeUndefined();
    }

    const throwingNotifier = new HttpDeployHookNotifier({
      logger,
      fetchFn: async () => {
        throw new TypeError("network down");
      },
    });
    await expect(
      throwingNotifier.notify({
        siteId: "site-1",
        siteUrl: "https://blog.example.com",
        deployWebhookUrl: "https://api.cloudflare.com/hooks/very-secret-token?sig=xyz",
        event: "post.deleted",
        postUrl: "https://blog.example.com/notes/hello/",
      }),
    ).resolves.toBeUndefined();

    const timeoutNotifier = new HttpDeployHookNotifier({
      logger,
      timeoutMs: 25,
      fetchFn: (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("The operation was aborted.", "AbortError"));
          });
        }),
    });
    await expect(
      timeoutNotifier.notify({
        siteId: "site-1",
        siteUrl: "https://blog.example.com",
        deployWebhookUrl: "https://api.cloudflare.com/hooks/very-secret-token?sig=xyz",
        event: "post.published",
        postUrl: "https://blog.example.com/notes/hello/",
      }),
    ).resolves.toBeUndefined();

    expect(warnings).toHaveLength(4);
    const serializedWarnings = JSON.stringify(warnings);
    expect(serializedWarnings).not.toContain("very-secret-token");
    expect(serializedWarnings).not.toContain("sig=xyz");
    expect(serializedWarnings).toContain("api.cloudflare.com");
  });

  it("server/ISC-17: rejects unsafe or non-public HTTPS deploy webhook URLs on site save and direct notify", async () => {
    const githubClient = createMockGitHubClient({
      "owner-code": { id: "1001", login: "owner" },
    });
    const app = createApp({ githubClient });
    const { cookieHeader, csrfToken } = await loginViaMockGitHub(app, testEnv, "owner-code");

    const unsafeUrls = [
      "http://api.cloudflare.com/hook",
      "https://user:pass@api.cloudflare.com/hook",
      "https://localhost/hook",
      "https://sub.localhost/hook",
      "https://127.0.0.1/hook",
      "https://169.254.169.254/latest/meta-data/",
      "https://10.0.0.1/hook",
      "https://172.16.0.1/hook",
      "https://192.168.1.1/hook",
      "https://100.64.0.1/hook",
      "https://[::1]/hook",
      "https://[::ffff:127.0.0.1]/hook",
      "https://[fc00::1]/hook",
      "https://[fe80::1]/hook",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://intranet/hook",
    ];

    for (const unsafeUrl of unsafeUrls) {
      const saveRes = await app.fetch(
        new Request("http://localhost:8787/admin/sites", {
          method: "POST",
          headers: {
            Cookie: cookieHeader,
            "X-CSRF-Token": csrfToken,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            name: "Bad Hook",
            site_url: "https://blog.example.com",
            deploy_webhook_url: unsafeUrl,
          }),
        }),
        testEnv,
      );
      expect(saveRes.status, `expected 400 for ${unsafeUrl}`).toBe(400);

      let calledFetch = false;
      const warnings: Array<{ message: string; meta: unknown }> = [];
      const notifier = new HttpDeployHookNotifier({
        fetchFn: async () => {
          calledFetch = true;
          return new Response("ok", { status: 200 });
        },
        logger: {
          warn(message: unknown, meta?: unknown) {
            warnings.push({ message: String(message), meta });
          },
        },
      });
      await notifier.notify({
        siteId: "site-1",
        siteUrl: "https://blog.example.com",
        deployWebhookUrl: unsafeUrl,
        event: "post.created",
        postUrl: "https://blog.example.com/notes/hello/",
      });
      expect(calledFetch, `fetch should not be called for ${unsafeUrl}`).toBe(false);
      expect(warnings).toHaveLength(1);
      expect(JSON.stringify(warnings[0])).not.toContain(unsafeUrl);
    }
  });
});

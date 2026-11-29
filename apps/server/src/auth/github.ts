export interface GitHubUserProfile {
  id: string;
  login: string;
  name?: string | null;
  email?: string | null;
}

export interface GitHubOAuthClient {
  buildAuthorizeUrl(params: { clientId: string; redirectUri: string; state: string }): string;
  exchangeCodeForUser(params: {
    code: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
  }): Promise<GitHubUserProfile>;
}

export function createGitHubOAuthClient(fetchImpl: typeof fetch = fetch): GitHubOAuthClient {
  return {
    buildAuthorizeUrl({ clientId, redirectUri, state }): string {
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("client_id", clientId);
      url.searchParams.set("redirect_uri", redirectUri);
      url.searchParams.set("scope", "read:user user:email");
      url.searchParams.set("state", state);
      return url.toString();
    },

    async exchangeCodeForUser({
      code,
      clientId,
      clientSecret,
      redirectUri,
    }): Promise<GitHubUserProfile> {
      const tokenRes = await fetchImpl("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });

      if (!tokenRes.ok) {
        throw new Error(`GitHub token exchange failed with status ${tokenRes.status}`);
      }

      const tokenJson = (await tokenRes.json()) as { access_token?: string; error?: string };
      if (!tokenJson.access_token) {
        throw new Error(
          `GitHub token exchange returned no access token (${tokenJson.error ?? "unknown"})`,
        );
      }

      const userRes = await fetchImpl("https://api.github.com/user", {
        headers: {
          Authorization: `Bearer ${tokenJson.access_token}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "micropub-cms",
        },
      });

      if (!userRes.ok) {
        throw new Error(`GitHub user fetch failed with status ${userRes.status}`);
      }

      const userJson = (await userRes.json()) as {
        id: number | string;
        login: string;
        name?: string | null;
        email?: string | null;
      };

      return {
        id: String(userJson.id),
        login: userJson.login,
        name: userJson.name ?? null,
        email: userJson.email ?? null,
      };
    },
  };
}

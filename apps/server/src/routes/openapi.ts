import { Hono } from "hono";
import { getAppConfig, type AppEnv } from "../context";

export function buildOpenApiSpec(serverBaseUrl: string): Record<string, unknown> {
  const destination = {
    name: "mp-destination",
    in: "query",
    required: false,
    description:
      "Exact destination uid from q=config. Omit for the sole authorized Site or the authorized Admin default. All supplied values must agree.",
    schema: { type: "string", format: "uri" },
  };
  const exampleUid = `${serverBaseUrl}/destinations/0123456789abcdef01234567`;
  const postUrl = "https://journal.example.org/articles/spring/";
  const sharingParams = [
    { ...destination, example: exampleUid },
    {
      name: "url",
      in: "query",
      required: true,
      description: "Canonical URL of a post on the selected Site.",
      schema: { type: "string", format: "uri" },
      example: postUrl,
    },
  ];
  const sharingErrors = Object.fromEntries(
    Object.entries({
      400: "Invalid parameters or request body.",
      401: "Missing or invalid token.",
      403: "Insufficient scope or unauthorized Site.",
      404: "Post missing, deleted or unavailable to this token.",
    }).map(([code, description]) => [
      code,
      {
        description,
        content: { "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } } },
      },
    ]),
  );
  const retryId = "0123456789abcdef0123456789abcdef";
  return {
    openapi: "3.0.3",
    info: {
      title: "Micropub CMS API",
      version: "0.1.0",
      description:
        "Self-hosted Micropub & IndieAuth CMS running on Cloudflare Workers. Create a Bearer token on a site's Tokens page (/admin/sites/{id}/tokens) to authenticate protected endpoints.",
    },
    servers: [
      {
        url: serverBaseUrl,
        description: "Configured server base URL",
      },
    ],
    tags: [
      { name: "Discovery", description: "Health check and IndieAuth 1.1 metadata endpoints" },
      { name: "IndieAuth", description: "Token verification, exchange, and revocation" },
      { name: "Micropub", description: "Micropub queries and post mutations" },
      { name: "Media", description: "Per-site media uploads, media library, and delivery" },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
          description:
            "Scoped access token created on a site's Tokens page, /admin/sites/{id}/tokens (prefix mp_)",
        },
      },
      schemas: {
        ErrorResponse: {
          type: "object",
          properties: {
            error: { type: "string" },
            error_description: { type: "string" },
            scope: { type: "string" },
          },
          required: ["error"],
        },
        MicroformatsEntry: {
          type: "object",
          properties: {
            type: {
              type: "array",
              items: { type: "string" },
              example: ["h-entry"],
            },
            properties: {
              type: "object",
              additionalProperties: {
                type: "array",
                items: { type: "string" },
              },
            },
            "mp-destination": {
              type: "string",
              format: "uri",
            },
          },
        },
      },
    },
    paths: {
      "/syndication": {
        get: {
          tags: ["Micropub"],
          summary: "Read website and network results",
          security: [{ bearerAuth: [] }],
          description:
            "Requires read. Drafts and private posts also require draft, create or update. Use the destination uid from q=config. A null sharing value means no Ferryman request. Only update access returns a retryId for an eligible failure. Previews never add links to properties.syndication.",
          parameters: sharingParams,
          responses: {
            ...sharingErrors,
            200: {
              description: "Results for this post",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    required: ["url", "sharing"],
                    properties: {
                      url: { type: "string", format: "uri" },
                      sharing: {
                        type: "object",
                        nullable: true,
                        required: ["website", "dryRun", "networks"],
                        properties: {
                          website: {
                            type: "string",
                            enum: ["waiting", "failed", "ready", "skipped"],
                          },
                          dryRun: { type: "boolean" },
                          networks: {
                            type: "array",
                            items: {
                              type: "object",
                              required: ["network", "status", "url", "error", "retryId"],
                              properties: {
                                network: { type: "string" },
                                status: {
                                  type: "string",
                                  enum: [
                                    "waiting",
                                    "sending",
                                    "published",
                                    "preview",
                                    "failed",
                                    "uncertain",
                                    "cancelled",
                                  ],
                                },
                                url: { type: "string", format: "uri", nullable: true },
                                error: { type: "string", nullable: true },
                                retryId: { type: "string", nullable: true },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                  examples: {
                    preview: {
                      value: {
                        url: postUrl,
                        sharing: {
                          website: "ready",
                          dryRun: true,
                          networks: [
                            {
                              network: "BLUESKY",
                              status: "preview",
                              url: null,
                              error: null,
                              retryId: null,
                            },
                          ],
                        },
                      },
                    },
                    failure: {
                      value: {
                        url: postUrl,
                        sharing: {
                          website: "ready",
                          dryRun: false,
                          networks: [
                            {
                              network: "THREADS",
                              status: "failed",
                              url: null,
                              error: "Ferryman rate limit reached. Try again later.",
                              retryId,
                            },
                          ],
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/syndication/retry": {
        post: {
          tags: ["Micropub"],
          summary: "Retry one confirmed failure",
          security: [{ bearerAuth: [] }],
          description:
            "Requires update. Use the same Site and post URL and the one-use retryId from GET /syndication. The CMS rechecks the page and original settings. Refresh status after the attempt. Never automatically retry.",
          parameters: sharingParams,
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: false,
                  required: ["retryId"],
                  properties: { retryId: { type: "string", pattern: "^[a-f0-9]{32}$" } },
                },
                example: { retryId },
              },
            },
          },
          responses: {
            ...sharingErrors,
            204: { description: "Attempt recorded. Read status again for the outcome." },
            409: {
              description:
                "The failure is no longer eligible or the public page could not be verified.",
              content: {
                "application/json": {
                  example: {
                    error: "conflict",
                    error_description: "Check the public page and reload the sharing status.",
                  },
                },
              },
            },
          },
        },
      },
      "/health": {
        get: {
          tags: ["Discovery"],
          summary: "Health check",
          description: "Validates required Worker environment configuration.",
          responses: {
            "200": {
              description: "Server is healthy",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { status: { type: "string", example: "ok" } },
                    required: ["status"],
                  },
                },
              },
            },
            "500": { description: "Missing or invalid server configuration" },
          },
        },
      },
      "/sites/{handle}/.well-known/oauth-authorization-server": {
        get: {
          tags: ["Discovery"],
          summary: "CMS IndieAuth metadata for an existing Site",
          parameters: [{ name: "handle", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "404": { description: "Site not found" },
            "200": { $ref: "#/paths/~1.well-known~1oauth-authorization-server/get/responses/200" },
          },
        },
      },
      "/.well-known/oauth-authorization-server": {
        get: {
          tags: ["Discovery"],
          summary: "IndieAuth 1.1 authorization server metadata",
          responses: {
            "200": {
              description: "IndieAuth metadata document",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      issuer: { type: "string", format: "uri" },
                      authorization_endpoint: { type: "string", format: "uri" },
                      token_endpoint: { type: "string", format: "uri" },
                      revocation_endpoint: { type: "string", format: "uri" },
                      code_challenge_methods_supported: {
                        type: "array",
                        items: { type: "string" },
                      },
                      scopes_supported: {
                        type: "array",
                        items: { type: "string" },
                      },
                      response_types_supported: {
                        type: "array",
                        items: { type: "string" },
                      },
                      grant_types_supported: {
                        type: "array",
                        items: { type: "string" },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      "/micropub": {
        get: {
          tags: ["Micropub"],
          summary: "Query Micropub capabilities, categories, or posts",
          description:
            "q=config returns the authorized Sites. Use each permanent uid for requests and the public url for display.",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "q",
              in: "query",
              required: true,
              description: "Micropub query operation",
              schema: {
                type: "string",
                enum: ["config", "syndicate-to", "category", "source"],
              },
            },
            destination,
            {
              name: "url",
              in: "query",
              required: false,
              description: "Canonical post URL (used with q=source to fetch a single post)",
              schema: { type: "string", format: "uri" },
            },
            {
              name: "properties[]",
              in: "query",
              required: false,
              description: "Filter returned h-entry properties (used with q=source&url=...)",
              schema: { type: "array", items: { type: "string" } },
            },
            {
              name: "limit",
              in: "query",
              required: false,
              description: "Page size (1-100, default 20) for q=source list",
              schema: { type: "integer", minimum: 1, maximum: 100, default: 20 },
            },
            {
              name: "offset",
              in: "query",
              required: false,
              description: "Pagination offset (default 0) for q=source list",
              schema: { type: "integer", minimum: 0, default: 0 },
            },
            {
              name: "post-status",
              in: "query",
              required: false,
              description: "Filter post status (all/draft require draft, create, or update scope)",
              schema: { type: "string", enum: ["published", "draft", "all"] },
            },
            {
              name: "visibility",
              in: "query",
              required: false,
              description:
                "Filter post visibility. Without it, published posts that aren't public are left out (all/private require draft, create, or update scope)",
              schema: { type: "string", enum: ["public", "unlisted", "private", "all"] },
            },
            {
              name: "include_drafts",
              in: "query",
              required: false,
              description: "Set true to include drafts in q=source list",
              schema: { type: "boolean" },
            },
          ],
          responses: {
            "200": {
              description: "Query result (shape varies by q parameter)",
              content: {
                "application/json": {
                  schema: { type: "object" },
                  examples: {
                    config: {
                      summary: "Site destinations in q=config",
                      value: {
                        destination: [
                          { uid: exampleUid, name: "Notes", url: "https://notes.example.com" },
                        ],
                      },
                    },
                  },
                },
              },
            },
            "400": {
              description: "Invalid query parameter or unknown destination",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "401": {
              description: "Missing, invalid, or revoked Bearer token",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "403": {
              description: "Insufficient token scope or site restriction",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "404": {
              description: "Post not found (when querying q=source&url=...)",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
          },
        },
        post: {
          tags: ["Micropub"],
          summary: "Create, update, soft-delete, or undelete a post",
          parameters: [destination],
          description:
            "An update that would leave a published photo, video, bookmark or reply without its `photo`, `video`, `bookmark-of` or `in-reply-to` returns 400.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: { type: "object" },
                examples: {
                  createNote: {
                    summary: "Create a Note",
                    value: {
                      type: ["h-entry"],
                      properties: {
                        content: ["Hello from my local Micropub server!"],
                        category: ["indieweb", "testing"],
                      },
                    },
                  },
                  createArticle: {
                    summary: "Create an Article",
                    value: {
                      type: ["h-entry"],
                      properties: {
                        name: ["My First Local Article"],
                        content: ["Full article body goes here."],
                        category: ["writing", "indieweb"],
                      },
                    },
                  },
                  createBookmark: {
                    summary: "Create a Bookmark",
                    value: {
                      type: ["h-entry"],
                      properties: {
                        name: ["IndieWeb Micropub Spec"],
                        "bookmark-of": ["https://micropub.spec.indieweb.org/"],
                        content: ["Great reference for Micropub."],
                        category: ["indieweb"],
                      },
                    },
                  },
                  createPrivateBookmark: {
                    summary: "Create a private Bookmark",
                    value: {
                      type: ["h-entry"],
                      properties: {
                        "bookmark-of": ["https://example.org/read-later"],
                        visibility: ["private"],
                      },
                    },
                  },
                  createDraftSecondSite: {
                    summary: "Create a Draft on a specific site",
                    value: {
                      type: ["h-entry"],
                      "mp-destination": exampleUid,
                      properties: {
                        content: ["Draft note for second site"],
                        "post-status": ["draft"],
                      },
                    },
                  },
                  updatePost: {
                    summary: "Update a Post",
                    value: {
                      action: "update",
                      url: "https://example.com/articles/my-first-local-article/",
                      replace: {
                        name: ["Updated Article Title"],
                        content: ["Updated body content."],
                      },
                      add: {
                        category: ["edited"],
                      },
                    },
                  },
                  deletePost: {
                    summary: "Soft-Delete a Post",
                    value: {
                      action: "delete",
                      url: "https://example.com/articles/my-first-local-article/",
                    },
                  },
                  undeletePost: {
                    summary: "Restore (Undelete) a Post",
                    value: {
                      action: "undelete",
                      url: "https://example.com/articles/my-first-local-article/",
                    },
                  },
                },
              },
              "application/x-www-form-urlencoded": {
                schema: {
                  type: "object",
                  properties: {
                    h: { type: "string", example: "entry" },
                    action: { type: "string", enum: ["delete", "undelete"] },
                    url: { type: "string", format: "uri" },
                    name: { type: "string" },
                    content: { type: "string" },
                    "mp-destination": { type: "string", format: "uri" },
                  },
                },
              },
            },
          },
          responses: {
            "200": {
              description: "Post updated, deleted, or undeleted",
              content: { "application/json": { schema: { type: "object" } } },
            },
            "201": {
              description: "Post created",
              headers: {
                Location: {
                  description: "Canonical URL of the created post",
                  schema: { type: "string", format: "uri" },
                },
              },
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: { url: { type: "string", format: "uri" } },
                    required: ["url"],
                  },
                },
              },
            },
            "400": {
              description: "Unsupported post type or invalid request payload",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "401": {
              description: "Missing, invalid, or revoked Bearer token",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "403": {
              description: "Insufficient token scope or site restriction",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
            "404": {
              description: "Target post not found",
              content: {
                "application/json": { schema: { $ref: "#/components/schemas/ErrorResponse" } },
              },
            },
          },
        },
      },
      "/token": {
        get: {
          tags: ["IndieAuth"],
          summary: "Verify an access token",
          security: [{ bearerAuth: [] }],
          responses: {
            "200": {
              description: "Token introspection details",
              content: {
                "application/json": {
                  schema: {
                    type: "object",
                    properties: {
                      me: { type: "string", format: "uri" },
                      client_id: { type: "string" },
                      scope: { type: "string" },
                    },
                  },
                },
              },
            },
            "401": { description: "Missing or invalid token" },
          },
        },
        post: {
          tags: ["IndieAuth"],
          summary: "Exchange authorization code for token, or revoke a token",
          requestBody: {
            required: true,
            content: {
              "application/x-www-form-urlencoded": {
                schema: {
                  type: "object",
                  properties: {
                    grant_type: { type: "string", example: "authorization_code" },
                    code: { type: "string" },
                    client_id: { type: "string" },
                    redirect_uri: { type: "string", format: "uri" },
                    code_verifier: { type: "string" },
                    action: { type: "string", enum: ["revoke"] },
                    token: { type: "string" },
                  },
                },
              },
            },
          },
          responses: {
            "200": { description: "Token issued or revoked" },
            "400": { description: "Invalid authorization code or PKCE verifier" },
          },
        },
      },
      "/media": {
        get: {
          tags: ["Media"],
          summary: "List a site's uploaded media assets, newest first",
          description:
            "Requires the media, read, or create scope. Location is null until resolved. Display its attribution with a link to https://www.openstreetmap.org/copyright when showing a place.",
          security: [{ bearerAuth: [] }],
          parameters: [
            {
              name: "q",
              in: "query",
              required: true,
              schema: { type: "string", enum: ["source"] },
            },
            destination,
            { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100 } },
            { name: "offset", in: "query", schema: { type: "integer", minimum: 0 } },
          ],
          responses: {
            "200": {
              description:
                "Media assets for the target site with paging metadata. `rights` holds nullable `creator`, `copyrightNotice`, `licenseUrl` and `sourceUrl` fields; when `rights` is `null`, the Site owner's default applies. Videos also have a `status` (`processing`, `ready` or `failed`) and a nullable `duration` in seconds, and their `variants` are poster images.",
              content: {
                "application/json": {
                  example: {
                    items: [
                      {
                        url: "https://media.example.com/3f9a1c/2026/11/0123456789ab-sunset-w960.webp",
                        published: "2026-11-29T12:00:00.000Z",
                        name: "sunset.jpg",
                        "content-type": "image/webp",
                        size: 84210,
                        width: 3024,
                        height: 4032,
                        variants: {
                          "480": {
                            url: "https://media.example.com/3f9a1c/2026/11/0123456789ab-sunset-w480.webp",
                            width: 480,
                            height: 640,
                          },
                          "960": {
                            url: "https://media.example.com/3f9a1c/2026/11/0123456789ab-sunset-w960.webp",
                            width: 960,
                            height: 1280,
                          },
                          "1200": {
                            url: "https://media.example.com/3f9a1c/2026/11/0123456789ab-sunset-w1200.webp",
                            width: 1200,
                            height: 1600,
                          },
                          "1600": {
                            url: "https://media.example.com/3f9a1c/2026/11/0123456789ab-sunset-w1600.webp",
                            width: 1600,
                            height: 2133,
                          },
                        },
                        exif: {
                          make: "FUJIFILM",
                          model: "X-T5",
                          lens: "XF35mmF2 R WR",
                          focalLengthMm: 35,
                          aperture: 2.8,
                          shutterSpeed: "1/250",
                          iso: 400,
                          capturedAt: "2026-11-29T09:00:00",
                          tzOffset: "+05:30",
                        },
                        location: {
                          city: "Bengaluru",
                          region: "Karnataka",
                          country: "India",
                          countryCode: "IN",
                          attribution: "© OpenStreetMap contributors",
                        },
                        rights: {
                          creator: "NASA",
                          copyrightNotice: null,
                          licenseUrl: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
                          sourceUrl: "https://images.nasa.gov/",
                        },
                      },
                    ],
                    paging: { limit: 20, offset: 0, total: 1, hasMore: false },
                  },
                },
              },
            },
            "400": { description: "Missing or unsupported q, or unknown mp-destination" },
            "401": { description: "Unauthorized" },
            "403": { description: "Forbidden" },
          },
        },
        post: {
          tags: ["Media"],
          summary: "Upload an image (JPEG, PNG, WebP, GIF, or AVIF up to 20 MB) or a video",
          parameters: [destination],
          description:
            "Requires the media or create scope. Identical bytes uploaded to the same site return the existing asset. Servers with video conversion turned on also accept MP4 and MOV files up to 90 MB; the returned URL works once the video is converted.",
          security: [{ bearerAuth: [] }],
          requestBody: {
            required: true,
            content: {
              "multipart/form-data": {
                schema: {
                  type: "object",
                  required: ["file"],
                  properties: {
                    file: { type: "string", format: "binary" },
                    "mp-destination": { type: "string", format: "uri" },
                  },
                },
              },
            },
          },
          responses: {
            "201": {
              description: "Stored; Location and the JSON url hold the public media URL",
              headers: { Location: { schema: { type: "string", format: "uri" } } },
            },
            "400": { description: "Missing file part or unsupported media type" },
            "401": { description: "Unauthorized" },
            "403": { description: "Forbidden" },
            "413": { description: "Image exceeds 20 MB or video exceeds 90 MB" },
          },
        },
      },
      "/media-files/{key}": {
        get: {
          tags: ["Media"],
          summary: "Serve a stored media asset (public, immutable)",
          parameters: [{ name: "key", in: "path", required: true, schema: { type: "string" } }],
          responses: {
            "200": { description: "File bytes with immutable cache headers" },
            "206": { description: "The requested byte range" },
            "416": { description: "Range starts past the end of the file" },
            "404": { description: "Not found" },
          },
        },
      },
    },
  };
}

export const openapiRoute = new Hono<AppEnv>();

openapiRoute.get("/openapi.json", (c) => {
  const config = getAppConfig(c);
  c.header("Access-Control-Allow-Origin", "*");
  return c.json(buildOpenApiSpec(config.serverBaseUrl));
});

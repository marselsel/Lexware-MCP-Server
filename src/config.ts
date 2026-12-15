/**
 * Configuration for the Lexware MCP server.
 *
 * Parsed and validated once at startup from environment variables. Kept free of
 * any Skybridge/Express imports so it can be unit-tested in isolation.
 */

// The allow-list default lives with the fetcher that enforces it, so the documented
// default and the applied default cannot drift apart.
import { DEFAULT_ALLOWED_HOSTS } from "./uploads/fetch-url.js";

/** Minimum length for `MCP_AUTH_TOKEN`. A 32-hex-char token is 32 chars. */
export const MIN_TOKEN_LENGTH = 16;

/** Thrown when the environment is misconfigured. Message is safe to print. */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

/** Which tiers of tools should be registered, after applying READ_ONLY. */
export interface Capabilities {
  /** Read tools are always available. */
  read: true;
  /** Create-draft tools (invoices/quotations/contacts). */
  drafts: boolean;
  /** Finalize / legally-binding write tools. */
  finalize: boolean;
  /**
   * `upload-file-from-url`, the server-side URL fetcher. Off by default and gated
   * separately from the rest of the drafts tier, because it is the one tool that makes
   * this server originate outbound requests to a location the model chose — a class of
   * risk (SSRF) the other write tools simply do not have. An operator who wants drafts
   * should not silently get an outbound fetcher along with them.
   */
  urlUpload: boolean;
}

/**
 * How `/mcp` is protected. Three modes, resolved in this precedence:
 * OAuth (if `OAUTH_ISSUER` set) → static bearer (if `MCP_AUTH_TOKEN` set) →
 * none (only if `MCP_ALLOW_UNAUTHENTICATED=true`). Otherwise startup fails closed.
 */
export type AuthConfig =
  | {
      mode: "oauth";
      /** Authorization server issuer (e.g. the WorkOS AuthKit domain URL). */
      issuer: string;
      /** JWKS endpoint used to verify access-token signatures. */
      jwksUrl: string;
      /** Expected `aud` claim / Resource Indicator — this server's public URL. */
      resource: string;
      /** Verify the token `aud` matches `resource`. Disable if the provider has no Resource Indicator configured. */
      verifyAudience: boolean;
      /**
       * Additional accepted `aud` values, beyond the ones derived from `resource`.
       * Needed for IdPs that do not honour the Resource Indicator: Microsoft Entra
       * always puts the API's client ID (a GUID) in `aud` of a v2.0 token, never the
       * Application ID URI. Without this the audience check can never match, and every
       * token is rejected with 401. Keeps `verifyAudience` on — the GUID is unique to
       * this app, so a token minted for a different app on the same tenant is still
       * rejected. Comma-separated via OAUTH_AUDIENCE.
       */
      extraAudiences: string[];
      /**
       * Scopes advertised in the protected-resource metadata (RFC 9728
       * `scopes_supported`), so a client knows what to request. Empty means "advertise
       * nothing", which leaves the document exactly as it was before this option existed.
       * Needed for IdPs that reject an authorization request without a `scope` parameter
       * (Microsoft Entra: AADSTS900144). Comma-separated via OAUTH_SCOPES_SUPPORTED.
       */
      scopesSupported: string[];
      /** If non-empty, the user's email domain must be one of these (hard backstop). */
      allowedEmailDomains: string[];
      /** OIDC userinfo endpoint, used to fetch email when it isn't a token claim. */
      userinfoUrl: string;
      /** Authorization endpoint advertised in AS metadata (overridable for non-WorkOS IdPs). */
      authorizationEndpoint: string;
      /** Token endpoint advertised in AS metadata (overridable for non-WorkOS IdPs). */
      tokenEndpoint: string;
      /**
       * Dynamic client registration endpoint advertised in AS metadata, or `undefined`
       * to advertise none. Set `OAUTH_REGISTRATION_ENDPOINT=none` when the issuer does
       * not support DCR: advertising an endpoint that rejects every request is worse
       * than omitting the (optional, per RFC 8414) field, because a client will attempt
       * registration and fail instead of falling back to a pre-registered client.
       */
      registrationEndpoint: string | undefined;
    }
  | { mode: "static"; token: string }
  | { mode: "none" };

/**
 * Whether create-finalized-* also asks the HUMAN before issuing, through MCP elicitation
 * (`LEXWARE_FINALIZE_ELICITATION`):
 *
 * - `off` (default): only `confirm_finalize`, which the model sets itself.
 * - `when-supported`: a confirmation form when the client declares form elicitation;
 *   clients that do not (every 2025-11-25 client, claude.ai today) finalize as before.
 * - `required`: refuse to finalize on a client that cannot show the form.
 *
 * Off by default because client support is uneven: claude.ai has none yet, and Claude
 * Cowork declares the capability but has been reported to hang on the request
 * (anthropics/claude-ai-mcp#153, #1046).
 */
export type FinalizeElicitation = "off" | "when-supported" | "required";

const FINALIZE_ELICITATION_MODES: readonly FinalizeElicitation[] = ["off", "when-supported", "required"];

/** The codec's floor: an HMAC-SHA256 key shorter than 32 bytes is refused. */
const MIN_REQUEST_STATE_KEY_BYTES = 32;

export interface Config {
  lexwareApiKey: string;
  /** Base URL without a trailing slash, e.g. `https://api.lexware.io`. */
  lexwareApiBaseUrl: string;
  /** Web-app base for building document deeplinks, e.g. `https://app.lexware.de`. */
  lexwareAppBaseUrl: string;
  auth: AuthConfig;
  /**
   * This server's public base URL, used to build the `/upload/:ticket` links that
   * `create-upload-ticket` hands to a browser and bakes into its curl command.
   *
   * Deliberately NOT part of {@link AuthConfig}: where this server is reachable is a
   * deployment fact, not an auth one. Deriving it from the auth mode — OAuth resource
   * or else loopback — meant a static-token deployment behind a real domain (a
   * supported mode, see README) handed out `http://127.0.0.1:8080/upload/…`, a link
   * that resolves nowhere but inside the container.
   */
  publicBaseUrl: string;
  /**
   * Hosts `upload-file-from-url` may fetch from (`LEXWARE_UPLOAD_ALLOWED_HOSTS`,
   * comma-separated). Unset means the built-in Microsoft file-sharing list; see
   * {@link resolveUploadAllowedHosts} for why setting it REPLACES rather than extends,
   * and why an empty value blocks everything.
   */
  uploadAllowedHosts: string[];
  port: number;
  debugLogging: boolean;
  capabilities: Capabilities;
  finalizeElicitation: FinalizeElicitation;
  /**
   * HMAC key for the elicitation round-trip state (`LEXWARE_REQUEST_STATE_KEY`, at least
   * 32 bytes). Unset means a random per-process key: enough for the single instance this
   * server is deployed as, at the cost of an in-flight confirmation failing across a
   * restart. Set it when more than one instance can answer the same client.
   */
  requestStateKey?: string;
  /**
   * Limits for turning downloaded files into page images (src/tools/file-content.ts). Lower
   * them on a small instance: rendering a page peaks at about 12 bytes per image pixel.
   */
  fileRendering: {
    /** `LEXWARE_MAX_DECODE_MP`: largest image decoded, in pixels (default 50 MP). */
    maxDecodePixels: number;
    /** `LEXWARE_RENDER_TIME_BUDGET_MS`: time one download may spend on page images (default 20 s). */
    timeBudgetMs: number;
  };
  /** Non-fatal configuration notices to log at startup (e.g. a flag that was overridden). */
  warnings: string[];
}

const DEFAULT_BASE_URL = "https://api.lexware.io";
export const DEFAULT_APP_BASE_URL = "https://app.lexware.de";
const DEFAULT_PORT = 8080;

/** Parse a boolean env value. Accepts true/1/yes/on (case-insensitive). */
function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const v = raw.trim().toLowerCase();
  if (["true", "1", "yes", "on"].includes(v)) return true;
  if (["false", "0", "no", "off"].includes(v)) return false;
  throw new ConfigError(`Invalid boolean value "${raw}" (expected true/false).`);
}

/** Parse an integer env value within [min, max], or the fallback when unset. */
function parseIntInRange(raw: string | undefined, name: string, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number(raw.trim());
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new ConfigError(`Invalid ${name} "${raw}" (expected an integer ${min}-${max}).`);
  }
  return n;
}

function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_PORT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > 65535) {
    throw new ConfigError(`Invalid PORT "${raw}" (expected an integer 1-65535).`);
  }
  return n;
}

/**
 * Require HTTPS for configured URLs (OAuth issuer/JWKS/userinfo/resource, API/app bases), allowing
 * plain http only for loopback so local mocks/testing still work. HTTPS matters most for the
 * JWKS fetch — over http a network attacker could serve forged signing keys and bypass auth.
 */
function isAllowedUrlProtocol(url: URL): boolean {
  if (url.protocol === "https:") return true;
  const loopback =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1" ||
    url.hostname === "[::1]" ||
    url.hostname === "::1";
  return url.protocol === "http:" && loopback;
}

function normalizeUrl(raw: string | undefined, fallback: string, varName: string): string {
  const value = raw?.trim() || fallback;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`Invalid ${varName} "${value}".`);
  }
  if (!isAllowedUrlProtocol(url)) {
    throw new ConfigError(`${varName} must be https:// (http:// is allowed only for localhost): "${value}".`);
  }
  // Strip a trailing slash so callers can join with `/v1/...`.
  return url.toString().replace(/\/+$/, "");
}

/**
 * Validate an OAuth issuer URL **without** altering it. The `iss` claim must
 * match byte-for-byte, and some providers' canonical issuers end in `/` (Auth0)
 * while others don't (WorkOS) — so we preserve the operator's exact string
 * rather than round-tripping through `URL` (which would add/strip a slash).
 */
function validateIssuerUrl(raw: string): string {
  const value = raw.trim();
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ConfigError(`Invalid OAUTH_ISSUER "${value}".`);
  }
  if (!isAllowedUrlProtocol(url)) {
    throw new ConfigError(`OAUTH_ISSUER must be https:// (http:// is allowed only for localhost): "${value}".`);
  }
  return value;
}

/**
 * The server's base URL from a configured URL that may name the MCP endpoint itself.
 *
 * `OAUTH_RESOURCE` SHOULD be the endpoint (`https://host/mcp`): that is the URL users
 * enter in Claude, which Claude sends as the RFC 8707 `resource` and expects the
 * protected-resource metadata to repeat exactly. The upload routes live beside `/mcp`,
 * not under it, so links are built from the base — without this, following the advice
 * would hand out `https://host/mcp/upload/…`, which does not exist.
 */
function withoutMcpPath(url: string): string {
  return url.replace(/\/mcp$/, "");
}

/**
 * Resolve this server's public base URL — in EVERY auth mode, not just OAuth.
 *
 * `OAUTH_RESOURCE` first, so an OAuth deployment can never drift from the value its
 * token audience is built from; then `SERVER_URL`, which the README already documents
 * as "this server's public URL" and which was previously read only inside the OAuth
 * branch (a static-token or unauthenticated deployment set it and it was ignored).
 * Only with neither set does the loopback fallback apply: correct for a local run,
 * and honest about being unusable anywhere else.
 *
 * Validated through {@link normalizeUrl} like every other configured URL, so a typo
 * or a plain-http public URL fails at startup rather than being pasted into a curl
 * command an operator then runs.
 */
function resolvePublicBaseUrl(env: NodeJS.ProcessEnv, port: number): string {
  const resource = env.OAUTH_RESOURCE?.trim();
  if (resource) return withoutMcpPath(normalizeUrl(resource, resource, "OAUTH_RESOURCE"));
  const serverUrl = env.SERVER_URL?.trim();
  if (serverUrl) return withoutMcpPath(normalizeUrl(serverUrl, serverUrl, "SERVER_URL"));
  // The loopback fallback must name the port the server actually LISTENS on.
  // Under `skybridge dev` that is `__PORT` — skybridge picks it itself (~3000)
  // and plain PORT is never consulted; using `port` (default 8080) there handed
  // out links refusing connections on the very machine the fallback exists for.
  // `npm start` is unaffected: server.ts copies config.port into __PORT only
  // AFTER config is loaded, so __PORT is present here only when something else
  // (skybridge dev, or an operator) chose the bound port explicitly.
  const bound = env.__PORT?.trim();
  const boundPort = bound && /^\d+$/.test(bound) ? Number(bound) : NaN;
  return `http://127.0.0.1:${boundPort >= 1 && boundPort <= 65535 ? boundPort : port}`;
}

/**
 * Hosts `upload-file-from-url` may fetch from.
 *
 * Three properties, each chosen deliberately:
 *
 *  - **Unset means the built-in Microsoft file-sharing list**, so an operator who never
 *    touches the variable behaves exactly as if it did not exist.
 *  - **A configured list REPLACES the defaults, it does not extend them.** Extending
 *    would make Microsoft's domains impossible to opt out of, which is the wrong default
 *    for a self-hosted server that may have nothing to do with M365.
 *  - **An empty value blocks every host**, disabling the tool. An allow-list that cannot
 *    be emptied cannot be used to switch the feature off, and "empty means allow
 *    everything" would turn a typo into an open SSRF surface. Hence `??` and not `||`.
 */
function resolveUploadAllowedHosts(env: NodeJS.ProcessEnv): string[] {
  const raw = env.LEXWARE_UPLOAD_ALLOWED_HOSTS;
  // Copy, not the shared module-level array by reference: nothing mutates the resolved
  // list today, but handing back DEFAULT_ALLOWED_HOSTS itself means a future sort/push on
  // `config.uploadAllowedHosts` would silently corrupt the default for the whole process.
  if (raw === undefined) return [...DEFAULT_ALLOWED_HOSTS];
  return raw
    .split(",")
    // Strip a leading dot (the cookie/Java `.sharepoint.com` convention): isAllowedHost
    // already matches subdomains on a dot boundary, so a `.`-prefixed entry would match
    // NOTHING and silently block the very host the operator meant to allow.
    .map((h) => h.trim().toLowerCase().replace(/^\.+/, ""))
    .filter(Boolean);
}

/** Resolve how `/mcp` is authenticated, failing closed if nothing is configured. */
function resolveAuth(env: NodeJS.ProcessEnv): AuthConfig {
  const issuerRaw = env.OAUTH_ISSUER?.trim();
  const token = env.MCP_AUTH_TOKEN?.trim() || undefined;

  // 1) OAuth takes precedence when an issuer is configured.
  if (issuerRaw) {
    const issuer = validateIssuerUrl(issuerRaw);
    // Join derived endpoints onto a slash-free base so a trailing-slash issuer
    // (e.g. Auth0) doesn't produce `//oauth2/...`.
    const issuerBase = issuer.replace(/\/+$/, "");
    const resourceRaw = env.OAUTH_RESOURCE?.trim() || env.SERVER_URL?.trim();
    if (!resourceRaw) {
      throw new ConfigError(
        "OAUTH_RESOURCE (or SERVER_URL) is required in OAuth mode — set it to this server's public URL (the token audience / Resource Indicator).",
      );
    }
    const resource = normalizeUrl(resourceRaw, resourceRaw, "OAUTH_RESOURCE");
    const allowedEmailDomains = (env.OAUTH_ALLOWED_EMAIL_DOMAINS ?? "")
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter(Boolean);
    const userinfoUrl = normalizeUrl(
      env.OAUTH_USERINFO_URL,
      `${issuerBase}/oauth2/userinfo`,
      "OAUTH_USERINFO_URL",
    );
    const jwksUrl = normalizeUrl(env.OAUTH_JWKS_URL, `${issuerBase}/oauth2/jwks`, "OAUTH_JWKS_URL");
    const verifyAudience = parseBool(env.OAUTH_VERIFY_AUDIENCE, true);
    // Not run through normalizeUrl: Entra audiences are bare GUIDs, not URLs.
    const extraAudiences = (env.OAUTH_AUDIENCE ?? "")
      .split(",")
      .map((a) => a.trim())
      .filter(Boolean);
    // Not run through normalizeUrl: scopes are opaque strings, and IdPs use both bare
    // names ("openid") and URI-shaped ones ("api://<client-id>/mcp.access").
    // Split on commas AND whitespace: a scope value can never contain a space
    // (RFC 6749 §3.3), so `openid email` — the form scopes appear in everywhere else
    // in OAuth — is unambiguous and must not become one bogus scope named "openid email".
    const scopesSupported = (env.OAUTH_SCOPES_SUPPORTED ?? "")
      .split(/[,\s]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    // Endpoints default to the WorkOS-AuthKit layout but are overridable so other
    // IdPs (Auth0: /authorize + /oauth/token; Keycloak; Clerk) advertise correctly
    // in the /.well-known/oauth-authorization-server metadata.
    const authorizationEndpoint = normalizeUrl(
      env.OAUTH_AUTHORIZATION_ENDPOINT,
      `${issuerBase}/oauth2/authorize`,
      "OAUTH_AUTHORIZATION_ENDPOINT",
    );
    const tokenEndpoint = normalizeUrl(
      env.OAUTH_TOKEN_ENDPOINT,
      `${issuerBase}/oauth2/token`,
      "OAUTH_TOKEN_ENDPOINT",
    );
    // `none` opts out of advertising DCR entirely. Checked before normalizeUrl, which
    // would reject it as an invalid URL. Any other value (or unset) keeps the derived
    // default, so existing deployments are unaffected.
    const registrationRaw = env.OAUTH_REGISTRATION_ENDPOINT?.trim();
    const registrationEndpoint =
      registrationRaw?.toLowerCase() === "none"
        ? undefined
        : normalizeUrl(
            env.OAUTH_REGISTRATION_ENDPOINT,
            `${issuerBase}/oauth2/register`,
            "OAUTH_REGISTRATION_ENDPOINT",
          );
    return {
      mode: "oauth",
      issuer,
      jwksUrl,
      resource,
      verifyAudience,
      extraAudiences,
      scopesSupported,
      allowedEmailDomains,
      userinfoUrl,
      authorizationEndpoint,
      tokenEndpoint,
      registrationEndpoint,
    };
  }

  // 2) Static bearer token.
  if (token) {
    if (token.length < MIN_TOKEN_LENGTH) {
      throw new ConfigError(
        `MCP_AUTH_TOKEN is too weak (min ${MIN_TOKEN_LENGTH} chars). Generate one with \`openssl rand -hex 32\`.`,
      );
    }
    return { mode: "static", token };
  }

  // 3) Explicitly unauthenticated, or fail closed. (Parsed here, not earlier, so a
  // malformed value can't abort startup when OAuth/static auth is configured.)
  if (parseBool(env.MCP_ALLOW_UNAUTHENTICATED, false)) {
    return { mode: "none" };
  }
  throw new ConfigError(
    "No auth configured for /mcp. Set OAUTH_ISSUER (OAuth) or MCP_AUTH_TOKEN (static bearer, " +
      "e.g. `openssl rand -hex 32`), or set MCP_ALLOW_UNAUTHENTICATED=true to run without auth (NOT recommended).",
  );
}

/**
 * Load and validate configuration. Throws {@link ConfigError} on any problem so
 * the process can exit with a clear, secret-free message.
 *
 * @param env - environment source (defaults to `process.env`); injectable for tests.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const lexwareApiKey = env.LEXWARE_API_KEY?.trim();
  if (!lexwareApiKey) {
    throw new ConfigError(
      "LEXWARE_API_KEY is required. Create one at https://app.lexware.de/addons/public-api",
    );
  }

  const auth = resolveAuth(env);
  const port = parsePort(env.PORT);

  const readOnly = parseBool(env.LEXWARE_READ_ONLY, false);
  // READ_ONLY is a hard override: it wins over the individual enable flags.
  const enableFinalize = readOnly ? false : parseBool(env.LEXWARE_ENABLE_FINALIZE, false);
  // Finalize implies drafts: the finalize tier issues legally-binding versions of
  // draft documents, so enabling it without drafts would expose ONLY the
  // irreversible create-finalized-* tools (no safe draft path). Never allow that.
  const draftsRequested = parseBool(env.LEXWARE_ENABLE_DRAFTS, true);
  const enableDrafts = readOnly ? false : draftsRequested || enableFinalize;
  // Opt-in, and only meaningful inside the drafts tier (it writes a file to Lexware).
  // Unlike finalize→drafts, this one does NOT pull drafts up: an outbound fetcher is
  // not something to enable as a side effect of a flag about uploads.
  const urlUploadRequested = parseBool(env.LEXWARE_ENABLE_URL_UPLOAD, false);
  const enableUrlUpload = enableDrafts && urlUploadRequested;
  const uploadAllowedHosts = resolveUploadAllowedHosts(env);

  const elicitationRaw = env.LEXWARE_FINALIZE_ELICITATION?.trim().toLowerCase() || "off";
  if (!(FINALIZE_ELICITATION_MODES as readonly string[]).includes(elicitationRaw)) {
    throw new ConfigError(
      `LEXWARE_FINALIZE_ELICITATION must be one of ${FINALIZE_ELICITATION_MODES.join(", ")}: "${elicitationRaw}".`,
    );
  }
  const finalizeElicitation = elicitationRaw as FinalizeElicitation;
  const requestStateKey = env.LEXWARE_REQUEST_STATE_KEY?.trim() || undefined;
  if (requestStateKey && Buffer.byteLength(requestStateKey, "utf8") < MIN_REQUEST_STATE_KEY_BYTES) {
    throw new ConfigError(
      `LEXWARE_REQUEST_STATE_KEY must be at least ${MIN_REQUEST_STATE_KEY_BYTES} bytes (e.g. \`openssl rand -hex 32\`).`,
    );
  }

  const warnings: string[] = [];
  if (finalizeElicitation !== "off" && !enableFinalize) {
    warnings.push(
      `LEXWARE_FINALIZE_ELICITATION=${finalizeElicitation} has no effect: it confirms create-finalized-* ` +
        "calls, and the finalize tier is disabled (LEXWARE_ENABLE_FINALIZE).",
    );
  }
  if (urlUploadRequested && !enableDrafts) {
    warnings.push(
      "LEXWARE_ENABLE_URL_UPLOAD=true has no effect: upload-file-from-url writes a file to Lexware and " +
        "lives in the drafts tier, which is disabled (LEXWARE_READ_ONLY / LEXWARE_ENABLE_DRAFTS).",
    );
  }
  if (enableUrlUpload && uploadAllowedHosts.length === 0) {
    warnings.push(
      "LEXWARE_ENABLE_URL_UPLOAD=true but LEXWARE_UPLOAD_ALLOWED_HOSTS is empty — every host is blocked, " +
        "so upload-file-from-url is registered but will refuse every URL.",
    );
  }
  if (!readOnly && !draftsRequested && enableFinalize) {
    warnings.push(
      "LEXWARE_ENABLE_DRAFTS=false was overridden to true because LEXWARE_ENABLE_FINALIZE=true — the " +
        "finalize tier issues binding versions of draft documents and cannot run without the drafts tier.",
    );
  }
  if (auth.mode === "oauth" && !auth.verifyAudience) {
    warnings.push(
      "OAUTH_VERIFY_AUDIENCE=false — this server accepts ANY valid token from the issuer, including one " +
        "minted for a different app on the same issuer (confused deputy). Register OAUTH_RESOURCE as a " +
        "Resource Indicator with your provider (WorkOS AuthKit supports it) so tokens carry it as `aud`, " +
        "then remove OAUTH_VERIFY_AUDIENCE.",
    );
  }
  // Outside OAuth mode, OAUTH_RESOURCE has exactly one remaining effect — it wins
  // over SERVER_URL as the base for upload links (resolvePublicBaseUrl). That is
  // easy to hit by accident: migrate from OAuth to a static token, remove
  // OAUTH_ISSUER, update SERVER_URL — and a stale OAUTH_RESOURCE left in the
  // environment silently keeps every ticket link pointing at the old host, with
  // nothing anywhere saying why. Say so at startup.
  if (auth.mode !== "oauth" && env.OAUTH_RESOURCE?.trim()) {
    warnings.push(
      "OAUTH_RESOURCE is set but OAuth mode is not enabled (no OAUTH_ISSUER). It still takes precedence " +
        "over SERVER_URL when building upload links — if that is stale, links point at the wrong host. " +
        "Unset OAUTH_RESOURCE or use SERVER_URL alone outside OAuth mode.",
    );
  }

  return {
    lexwareApiKey,
    lexwareApiBaseUrl: normalizeUrl(env.LEXWARE_API_BASE_URL, DEFAULT_BASE_URL, "LEXWARE_API_BASE_URL"),
    lexwareAppBaseUrl: normalizeUrl(
      env.LEXWARE_APP_BASE_URL,
      DEFAULT_APP_BASE_URL,
      "LEXWARE_APP_BASE_URL",
    ),
    auth,
    publicBaseUrl: resolvePublicBaseUrl(env, port),
    uploadAllowedHosts,
    port,
    debugLogging: parseBool(env.LEXWARE_DEBUG_LOGGING, false),
    capabilities: { read: true, drafts: enableDrafts, finalize: enableFinalize, urlUpload: enableUrlUpload },
    finalizeElicitation,
    requestStateKey,
    fileRendering: {
      maxDecodePixels: parseIntInRange(env.LEXWARE_MAX_DECODE_MP, "LEXWARE_MAX_DECODE_MP", 50, 1, 200) * 1_000_000,
      timeBudgetMs: parseIntInRange(env.LEXWARE_RENDER_TIME_BUDGET_MS, "LEXWARE_RENDER_TIME_BUDGET_MS", 20_000, 1_000, 120_000),
    },
    warnings,
  };
}

/** One-line, secret-free summary of effective capabilities for startup logging. */
export function describeCapabilities(config: Config): string {
  const tiers = ["read"];
  if (config.capabilities.drafts) tiers.push("drafts");
  if (config.capabilities.finalize) {
    tiers.push(config.finalizeElicitation === "off" ? "finalize" : `finalize(elicit:${config.finalizeElicitation})`);
  }
  if (config.capabilities.urlUpload) tiers.push("url-upload");
  const auth =
    config.auth.mode === "oauth"
      ? "oauth"
      : config.auth.mode === "static"
        ? "token-protected"
        : "UNAUTHENTICATED";
  return `tiers=[${tiers.join(", ")}] auth=${auth} base=${config.lexwareApiBaseUrl}`;
}

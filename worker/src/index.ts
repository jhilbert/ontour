interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  SESSION_SECRET: string;
  ADMIN_USERNAME: string;
  ADMIN_PASSWORD: string;
  R2_PUBLIC_BASE_URL?: string;
  ALLOWED_ORIGIN?: string;
}

type Session =
  | { kind: "anonymous" }
  | { kind: "admin" }
  | { kind: "friend"; userId: string; nickname: string };

interface SessionPayload {
  role: "admin" | "friend";
  userId?: string;
  nickname?: string;
  exp: number;
}

interface PostRow {
  id: string;
  location_name: string;
  lat: number;
  lng: number;
  text: string;
  created_at: string;
  updated_at: string;
}

interface PostImageRow {
  post_id: string;
  image_url: string;
  sort_order: number;
}

interface UserRow {
  id: string;
  nickname: string;
  password_hash: string;
  salt: string;
  info_message: string;
  approved: number;
  created_at: string;
  approved_at: string | null;
}

interface PostDto {
  id: string;
  locationName: string;
  lat: number;
  lng: number;
  text: string;
  images: string[];
  createdAt: string;
  updatedAt: string;
}

const SESSION_COOKIE = "ontour_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 14;
const encoder = new TextEncoder();

function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  return request.json() as Promise<Record<string, unknown>>;
}

function jsonResponse(
  request: Request,
  env: Env,
  payload: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    ...corsHeaders(request, env),
    ...(extraHeaders ?? {})
  });
  return new Response(JSON.stringify(payload), { status, headers });
}

function errorResponse(request: Request, env: Env, message: string, status: number): Response {
  return jsonResponse(request, env, { error: message }, status);
}

function corsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get("Origin");
  if (!origin || !isAllowedOrigin(origin, env.ALLOWED_ORIGIN)) {
    return {};
  }
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Credentials": "true",
    Vary: "Origin"
  };
}

function isAllowedOrigin(origin: string, configuredAllowOrigins?: string): boolean {
  if (!configuredAllowOrigins) {
    return false;
  }

  const allowRules = configuredAllowOrigins
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (allowRules.length === 0) {
    return false;
  }

  let originUrl: URL;
  try {
    originUrl = new URL(origin);
  } catch {
    return false;
  }

  for (const rule of allowRules) {
    if (rule === "*") {
      return true;
    }
    if (!rule.includes("*")) {
      if (rule === origin) {
        return true;
      }
      continue;
    }
    let ruleUrl: URL;
    try {
      ruleUrl = new URL(rule.replace("*.", "placeholder."));
    } catch {
      continue;
    }
    const wildcardHost = ruleUrl.hostname.replace(/^placeholder\./, "");
    if (originUrl.protocol !== ruleUrl.protocol) {
      continue;
    }
    if (originUrl.hostname === wildcardHost || originUrl.hostname.endsWith(`.${wildcardHost}`)) {
      return true;
    }
  }
  return false;
}

function optionsResponse(request: Request, env: Env): Response {
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    ...corsHeaders(request, env)
  });
  return new Response(null, { status: 204, headers });
}

function parseCookies(cookieHeader: string | null): Record<string, string> {
  if (!cookieHeader) {
    return {};
  }
  return cookieHeader.split(";").reduce<Record<string, string>>((acc, part) => {
    const [rawKey, ...rawValue] = part.trim().split("=");
    if (!rawKey) {
      return acc;
    }
    acc[rawKey] = decodeURIComponent(rawValue.join("="));
    return acc;
  }, {});
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
}

function base64UrlEncode(value: string): string {
  return btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): string {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return atob(padded);
}

async function hmacSign(content: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign"
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(content));
  return base64UrlEncode(String.fromCharCode(...new Uint8Array(signature)));
}

async function createSessionToken(payload: SessionPayload, secret: string): Promise<string> {
  const encodedPayload = base64UrlEncode(JSON.stringify(payload));
  const signature = await hmacSign(encodedPayload, secret);
  return `${encodedPayload}.${signature}`;
}

async function verifySessionToken(token: string, secret: string): Promise<SessionPayload | null> {
  const [payloadPart, signaturePart] = token.split(".");
  if (!payloadPart || !signaturePart) {
    return null;
  }
  const expectedSignature = await hmacSign(payloadPart, secret);
  if (expectedSignature !== signaturePart) {
    return null;
  }
  try {
    const payload = JSON.parse(base64UrlDecode(payloadPart)) as SessionPayload;
    if (!payload.exp || payload.exp < Date.now()) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(`${salt}:${password}`));
  return toHex(new Uint8Array(digest));
}

function sessionCookie(token: string, secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=${encodeURIComponent(token)}`, "HttpOnly", "Path=/", `Max-Age=${SESSION_TTL_SECONDS}`];
  if (secure) {
    parts.push("SameSite=None");
    parts.push("Secure");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}

function clearSessionCookie(secure: boolean): string {
  const parts = [`${SESSION_COOKIE}=`, "HttpOnly", "Path=/", "Expires=Thu, 01 Jan 1970 00:00:00 GMT", "Max-Age=0"];
  if (secure) {
    parts.push("SameSite=None");
    parts.push("Secure");
  } else {
    parts.push("SameSite=Lax");
  }
  return parts.join("; ");
}

async function getSession(request: Request, env: Env): Promise<Session> {
  const cookie = parseCookies(request.headers.get("Cookie"))[SESSION_COOKIE];
  if (!cookie) {
    return { kind: "anonymous" };
  }
  const payload = await verifySessionToken(cookie, env.SESSION_SECRET);
  if (!payload) {
    return { kind: "anonymous" };
  }
  if (payload.role === "admin") {
    return { kind: "admin" };
  }
  if (!payload.userId) {
    return { kind: "anonymous" };
  }
  const user = await env.DB.prepare("SELECT id, nickname, approved FROM users WHERE id = ?1")
    .bind(payload.userId)
    .first<{ id: string; nickname: string; approved: number }>();
  if (!user || user.approved !== 1) {
    return { kind: "anonymous" };
  }
  return { kind: "friend", userId: user.id, nickname: user.nickname };
}

function asNonEmptyString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function asNumber(value: unknown): number {
  if (typeof value === "number") {
    return value;
  }
  if (typeof value === "string" && value.trim() !== "") {
    return Number(value);
  }
  return Number.NaN;
}

function normalizeImages(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return Array.from(
    new Set(
      value
        .filter((entry): entry is string => typeof entry === "string")
        .map((entry) => entry.trim())
        .filter(Boolean)
    )
  );
}

function mapPost(row: PostRow, images: string[]): PostDto {
  return {
    id: row.id,
    locationName: row.location_name,
    lat: row.lat,
    lng: row.lng,
    text: row.text,
    images,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function encodeCursor(createdAt: string, id: string): string {
  return base64UrlEncode(`${createdAt}|${id}`);
}

function decodeCursor(cursor: string): { createdAt: string; id: string } | null {
  try {
    const decoded = base64UrlDecode(cursor);
    const [createdAt, id] = decoded.split("|");
    if (!createdAt || !id) {
      return null;
    }
    return { createdAt, id };
  } catch {
    return null;
  }
}

async function fetchImagesForPostIds(env: Env, postIds: string[]): Promise<Map<string, string[]>> {
  const map = new Map<string, string[]>();
  if (postIds.length === 0) {
    return map;
  }

  const placeholders = postIds.map((_, index) => `?${index + 1}`).join(", ");
  const query = `SELECT post_id, image_url, sort_order FROM post_images WHERE post_id IN (${placeholders}) ORDER BY post_id ASC, sort_order ASC`;
  const result = await env.DB.prepare(query)
    .bind(...postIds)
    .all<PostImageRow>();
  const rows = result.results ?? [];
  for (const row of rows) {
    const current = map.get(row.post_id) ?? [];
    current.push(row.image_url);
    map.set(row.post_id, current);
  }
  return map;
}

async function listPostsPage(
  env: Env,
  limit: number,
  cursor: { createdAt: string; id: string } | null
): Promise<{ posts: PostDto[]; nextCursor: string | null }> {
  const safeLimit = Math.max(1, Math.min(limit, 20));
  let query = "SELECT id, location_name, lat, lng, text, created_at, updated_at FROM posts";
  const args: unknown[] = [];
  if (cursor) {
    query += " WHERE (created_at < ?1 OR (created_at = ?1 AND id < ?2))";
    args.push(cursor.createdAt, cursor.id);
  }
  query += cursor ? " ORDER BY created_at DESC, id DESC LIMIT ?3" : " ORDER BY created_at DESC, id DESC LIMIT ?1";
  args.push(safeLimit + 1);

  const postsResult = await env.DB.prepare(query)
    .bind(...args)
    .all<PostRow>();
  const rows = postsResult.results ?? [];
  const pageRows = rows.slice(0, safeLimit);
  const imagesByPostId = await fetchImagesForPostIds(
    env,
    pageRows.map((row) => row.id)
  );
  const posts = pageRows.map((row) => mapPost(row, imagesByPostId.get(row.id) ?? []));

  if (rows.length > safeLimit && pageRows.length > 0) {
    const last = pageRows[pageRows.length - 1];
    return {
      posts,
      nextCursor: encodeCursor(last.created_at, last.id)
    };
  }
  return { posts, nextCursor: null };
}

async function listAllPosts(env: Env): Promise<PostDto[]> {
  const postRows = await env.DB.prepare(
    "SELECT id, location_name, lat, lng, text, created_at, updated_at FROM posts ORDER BY created_at DESC, id DESC"
  ).all<PostRow>();
  const rows = postRows.results ?? [];
  const imagesByPostId = await fetchImagesForPostIds(
    env,
    rows.map((row) => row.id)
  );
  return rows.map((row) => mapPost(row, imagesByPostId.get(row.id) ?? []));
}

async function createOrReplacePostImages(env: Env, postId: string, imageUrls: string[]): Promise<void> {
  await env.DB.prepare("DELETE FROM post_images WHERE post_id = ?1").bind(postId).run();
  if (imageUrls.length === 0) {
    return;
  }

  const statements = imageUrls.map((url, index) =>
    env.DB.prepare("INSERT INTO post_images (id, post_id, image_url, sort_order) VALUES (?1, ?2, ?3, ?4)").bind(
      `img_${crypto.randomUUID()}`,
      postId,
      url,
      index
    )
  );
  await env.DB.batch(statements);
}

function ensureAdmin(session: Session): session is { kind: "admin" } {
  return session.kind === "admin";
}

function mapManagedUser(user: UserRow): Record<string, unknown> {
  return {
    id: user.id,
    nickname: user.nickname,
    infoMessage: user.info_message,
    approved: user.approved === 1,
    createdAt: user.created_at,
    approvedAt: user.approved_at ?? undefined
  };
}

function imageExtension(name: string, mimeType: string): string {
  const lowerName = name.toLowerCase();
  if (lowerName.endsWith(".png")) {
    return ".png";
  }
  if (lowerName.endsWith(".webp")) {
    return ".webp";
  }
  if (lowerName.endsWith(".gif")) {
    return ".gif";
  }
  if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) {
    return ".jpg";
  }
  if (mimeType === "image/png") {
    return ".png";
  }
  if (mimeType === "image/webp") {
    return ".webp";
  }
  if (mimeType === "image/gif") {
    return ".gif";
  }
  return ".jpg";
}

function publicImageUrl(env: Env, origin: string, key: string): string {
  if (env.R2_PUBLIC_BASE_URL && env.R2_PUBLIC_BASE_URL.trim() !== "") {
    return `${env.R2_PUBLIC_BASE_URL.replace(/\/$/, "")}/${key}`;
  }
  return `${origin}/api/images/${key}`;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return optionsResponse(request, env);
    }

    const url = new URL(request.url);
    const { pathname } = url;

    if (pathname === "/health") {
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname === "/api/auth/session" && request.method === "GET") {
      const session = await getSession(request, env);
      return jsonResponse(request, env, { session });
    }

    if (pathname === "/api/auth/admin/login" && request.method === "POST") {
      const body = await parseJsonBody(request);
      const username = asNonEmptyString(body.username);
      const password = asNonEmptyString(body.password);
      if (!username || !password) {
        return errorResponse(request, env, "Username and password are required.", 400);
      }
      if (username !== env.ADMIN_USERNAME || password !== env.ADMIN_PASSWORD) {
        return errorResponse(request, env, "Invalid admin credentials.", 401);
      }
      const token = await createSessionToken(
        {
          role: "admin",
          exp: Date.now() + SESSION_TTL_SECONDS * 1000
        },
        env.SESSION_SECRET
      );
      return jsonResponse(request, env, { session: { kind: "admin" } }, 200, {
        "Set-Cookie": sessionCookie(token, url.protocol === "https:")
      });
    }

    if (pathname === "/api/auth/friend/register" && request.method === "POST") {
      const body = await parseJsonBody(request);
      const nickname = asNonEmptyString(body.nickname);
      const password = asNonEmptyString(body.password);
      const infoMessage = asNonEmptyString(body.infoMessage);

      if (nickname.length < 3) {
        return errorResponse(request, env, "Nickname must be at least 3 characters.", 400);
      }
      if (password.length < 6) {
        return errorResponse(request, env, "Password must be at least 6 characters.", 400);
      }
      if (infoMessage.length < 15) {
        return errorResponse(request, env, "Info message must be at least 15 characters.", 400);
      }

      const existing = await env.DB.prepare("SELECT id FROM users WHERE lower(nickname) = lower(?1)")
        .bind(nickname)
        .first<{ id: string }>();
      if (existing) {
        return errorResponse(request, env, "Nickname already exists.", 409);
      }

      const salt = crypto.randomUUID();
      const passwordHash = await hashPassword(password, salt);
      await env.DB.prepare(
        "INSERT INTO users (id, nickname, password_hash, salt, info_message, approved, created_at) VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)"
      )
        .bind(`user_${crypto.randomUUID()}`, nickname, passwordHash, salt, infoMessage, new Date().toISOString())
        .run();
      return jsonResponse(request, env, { ok: true }, 201);
    }

    if (pathname === "/api/auth/friend/login" && request.method === "POST") {
      const body = await parseJsonBody(request);
      const nickname = asNonEmptyString(body.nickname);
      const password = asNonEmptyString(body.password);
      if (!nickname || !password) {
        return errorResponse(request, env, "Nickname and password are required.", 400);
      }
      const user = await env.DB.prepare(
        "SELECT id, nickname, password_hash, salt, approved FROM users WHERE lower(nickname) = lower(?1)"
      )
        .bind(nickname)
        .first<{ id: string; nickname: string; password_hash: string; salt: string; approved: number }>();
      if (!user) {
        return errorResponse(request, env, "No user found with that nickname.", 404);
      }
      const candidateHash = await hashPassword(password, user.salt);
      if (candidateHash !== user.password_hash) {
        return errorResponse(request, env, "Wrong password.", 401);
      }
      if (user.approved !== 1) {
        return errorResponse(request, env, "Account is pending admin approval.", 403);
      }

      const token = await createSessionToken(
        {
          role: "friend",
          userId: user.id,
          nickname: user.nickname,
          exp: Date.now() + SESSION_TTL_SECONDS * 1000
        },
        env.SESSION_SECRET
      );
      return jsonResponse(
        request,
        env,
        { session: { kind: "friend", userId: user.id, nickname: user.nickname } },
        200,
        {
          "Set-Cookie": sessionCookie(token, url.protocol === "https:")
        }
      );
    }

    if (pathname === "/api/auth/logout" && request.method === "POST") {
      return jsonResponse(request, env, { ok: true }, 200, {
        "Set-Cookie": clearSessionCookie(url.protocol === "https:")
      });
    }

    if (pathname === "/api/posts" && request.method === "GET") {
      const limit = Number(url.searchParams.get("limit") ?? "5");
      const cursorValue = url.searchParams.get("cursor");
      const cursor = cursorValue ? decodeCursor(cursorValue) : null;
      if (cursorValue && !cursor) {
        return errorResponse(request, env, "Invalid cursor.", 400);
      }
      const page = await listPostsPage(env, limit, cursor);
      return jsonResponse(request, env, page);
    }

    if (pathname === "/api/posts" && request.method === "POST") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const body = await parseJsonBody(request);
      const locationName = asNonEmptyString(body.locationName);
      const lat = asNumber(body.lat);
      const lng = asNumber(body.lng);
      const text = asNonEmptyString(body.text);
      const images = normalizeImages(body.images);
      if (locationName.length < 2 || text.length < 10 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return errorResponse(request, env, "Invalid post payload.", 400);
      }
      const now = new Date().toISOString();
      const postId = `post_${crypto.randomUUID()}`;
      await env.DB.prepare(
        "INSERT INTO posts (id, location_name, lat, lng, text, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)"
      )
        .bind(postId, locationName, lat, lng, text, now, now)
        .run();
      await createOrReplacePostImages(env, postId, images);
      return jsonResponse(request, env, { ok: true }, 201);
    }

    if (pathname.startsWith("/api/posts/") && request.method === "PUT") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const postId = decodeURIComponent(pathname.slice("/api/posts/".length));
      const body = await parseJsonBody(request);
      const locationName = asNonEmptyString(body.locationName);
      const lat = asNumber(body.lat);
      const lng = asNumber(body.lng);
      const text = asNonEmptyString(body.text);
      const images = normalizeImages(body.images);
      if (locationName.length < 2 || text.length < 10 || !Number.isFinite(lat) || !Number.isFinite(lng)) {
        return errorResponse(request, env, "Invalid post payload.", 400);
      }

      const result = await env.DB.prepare(
        "UPDATE posts SET location_name = ?1, lat = ?2, lng = ?3, text = ?4, updated_at = ?5 WHERE id = ?6"
      )
        .bind(locationName, lat, lng, text, new Date().toISOString(), postId)
        .run();
      if (!result.meta || result.meta.changes < 1) {
        return errorResponse(request, env, "Post not found.", 404);
      }
      await createOrReplacePostImages(env, postId, images);
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname.startsWith("/api/posts/") && request.method === "DELETE") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const postId = decodeURIComponent(pathname.slice("/api/posts/".length));
      await env.DB.prepare("DELETE FROM post_images WHERE post_id = ?1").bind(postId).run();
      const result = await env.DB.prepare("DELETE FROM posts WHERE id = ?1").bind(postId).run();
      if (!result.meta || result.meta.changes < 1) {
        return errorResponse(request, env, "Post not found.", 404);
      }
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname === "/api/admin/posts" && request.method === "GET") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const posts = await listAllPosts(env);
      return jsonResponse(request, env, { posts });
    }

    if (pathname === "/api/admin/users" && request.method === "GET") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const result = await env.DB.prepare(
        "SELECT id, nickname, password_hash, salt, info_message, approved, created_at, approved_at FROM users ORDER BY created_at DESC"
      ).all<UserRow>();
      const users = result.results ?? [];
      return jsonResponse(request, env, {
        pending: users.filter((user) => user.approved !== 1).map(mapManagedUser),
        approved: users.filter((user) => user.approved === 1).map(mapManagedUser)
      });
    }

    if (pathname.startsWith("/api/admin/users/") && pathname.endsWith("/approve") && request.method === "POST") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const userId = decodeURIComponent(pathname.slice("/api/admin/users/".length, -"/approve".length));
      const result = await env.DB.prepare("UPDATE users SET approved = 1, approved_at = ?1 WHERE id = ?2")
        .bind(new Date().toISOString(), userId)
        .run();
      if (!result.meta || result.meta.changes < 1) {
        return errorResponse(request, env, "User not found.", 404);
      }
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname.startsWith("/api/admin/users/") && pathname.endsWith("/revoke") && request.method === "POST") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const userId = decodeURIComponent(pathname.slice("/api/admin/users/".length, -"/revoke".length));
      const result = await env.DB.prepare("UPDATE users SET approved = 0, approved_at = NULL WHERE id = ?1")
        .bind(userId)
        .run();
      if (!result.meta || result.meta.changes < 1) {
        return errorResponse(request, env, "User not found.", 404);
      }
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname.startsWith("/api/admin/users/") && request.method === "DELETE") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const userId = decodeURIComponent(pathname.slice("/api/admin/users/".length));
      const result = await env.DB.prepare("DELETE FROM users WHERE id = ?1").bind(userId).run();
      if (!result.meta || result.meta.changes < 1) {
        return errorResponse(request, env, "User not found.", 404);
      }
      return jsonResponse(request, env, { ok: true });
    }

    if (pathname === "/api/uploads" && request.method === "POST") {
      const session = await getSession(request, env);
      if (!ensureAdmin(session)) {
        return errorResponse(request, env, "Admin access required.", 403);
      }
      const formData = await request.formData();
      const entries = formData.getAll("files");
      const files = entries.filter((entry): entry is File => entry instanceof File);
      if (files.length === 0) {
        return errorResponse(request, env, "No files provided.", 400);
      }

      const uploaded: { key: string; url: string }[] = [];
      for (const file of files) {
        if (!file.type.startsWith("image/")) {
          return errorResponse(request, env, `Unsupported file type: ${file.type}`, 400);
        }
        const extension = imageExtension(file.name, file.type);
        const key = `posts/${crypto.randomUUID()}${extension}`;
        await env.IMAGES.put(key, await file.arrayBuffer(), {
          httpMetadata: {
            contentType: file.type || "application/octet-stream"
          }
        });
        uploaded.push({ key, url: publicImageUrl(env, url.origin, key) });
      }
      return jsonResponse(request, env, { images: uploaded }, 201);
    }

    if (pathname.startsWith("/api/images/") && request.method === "GET") {
      const key = pathname.slice("/api/images/".length);
      if (!key || key.includes("..")) {
        return errorResponse(request, env, "Invalid image key.", 400);
      }
      const object = await env.IMAGES.get(key);
      if (!object || !object.body) {
        return errorResponse(request, env, "Image not found.", 404);
      }
      const headers = new Headers(corsHeaders(request, env));
      headers.set("Cache-Control", "public, max-age=31536000, immutable");
      if (object.httpMetadata?.contentType) {
        headers.set("Content-Type", object.httpMetadata.contentType);
      }
      return new Response(object.body, { status: 200, headers });
    }

    return errorResponse(request, env, "Not found.", 404);
  }
};

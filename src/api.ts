import type { ManagedUsers, Post, Session } from "./types";

const DEFAULT_WORKER_API_BASE = "https://ontour-api.hilbert.workers.dev";
const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? (import.meta.env.DEV ? "" : DEFAULT_WORKER_API_BASE)).replace(
  /\/$/,
  ""
);

class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function apiPath(path: string): string {
  return `${API_BASE}${path}`;
}

async function parseError(response: Response): Promise<string> {
  try {
    const json = (await response.json()) as { error?: string };
    return json.error ?? `Request failed (${response.status})`;
  } catch {
    return `Request failed (${response.status})`;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(apiPath(path), {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...(init?.headers ?? {})
    }
  });

  if (!response.ok) {
    const errorMessage = await parseError(response);
    throw new ApiError(errorMessage, response.status);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Unexpected error.";
}

export async function fetchSession(): Promise<Session> {
  const payload = await requestJson<{ session: Session }>("/api/auth/session", { method: "GET" });
  return payload.session;
}

export async function loginAdmin(username: string, password: string): Promise<Session> {
  const payload = await requestJson<{ session: Session }>("/api/auth/admin/login", {
    method: "POST",
    body: JSON.stringify({ username, password })
  });
  return payload.session;
}

export async function loginFriend(nickname: string, password: string): Promise<Session> {
  const payload = await requestJson<{ session: Session }>("/api/auth/friend/login", {
    method: "POST",
    body: JSON.stringify({ nickname, password })
  });
  return payload.session;
}

export async function registerFriend(nickname: string, password: string, infoMessage: string): Promise<void> {
  await requestJson("/api/auth/friend/register", {
    method: "POST",
    body: JSON.stringify({ nickname, password, infoMessage })
  });
}

export async function logoutSession(): Promise<void> {
  await requestJson("/api/auth/logout", { method: "POST" });
}

export interface PostPage {
  posts: Post[];
  nextCursor: string | null;
}

export async function fetchPostsPage(cursor: string | null, limit: number): Promise<PostPage> {
  const params = new URLSearchParams();
  params.set("limit", String(limit));
  if (cursor) {
    params.set("cursor", cursor);
  }
  return requestJson<PostPage>(`/api/posts?${params.toString()}`, { method: "GET" });
}

export async function fetchAdminPosts(): Promise<Post[]> {
  const payload = await requestJson<{ posts: Post[] }>("/api/admin/posts", { method: "GET" });
  return payload.posts;
}

export interface UpsertPostInput {
  locationName: string;
  lat: number;
  lng: number;
  text: string;
  images: string[];
}

export async function createPost(input: UpsertPostInput): Promise<void> {
  await requestJson("/api/posts", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export async function updatePost(postId: string, input: UpsertPostInput): Promise<void> {
  await requestJson(`/api/posts/${encodeURIComponent(postId)}`, {
    method: "PUT",
    body: JSON.stringify(input)
  });
}

export async function deletePost(postId: string): Promise<void> {
  await requestJson(`/api/posts/${encodeURIComponent(postId)}`, { method: "DELETE" });
}

export async function fetchAdminUsers(): Promise<ManagedUsers> {
  return requestJson<ManagedUsers>("/api/admin/users", { method: "GET" });
}

export async function approveUser(userId: string): Promise<void> {
  await requestJson(`/api/admin/users/${encodeURIComponent(userId)}/approve`, { method: "POST" });
}

export async function revokeUser(userId: string): Promise<void> {
  await requestJson(`/api/admin/users/${encodeURIComponent(userId)}/revoke`, { method: "POST" });
}

export async function removeUser(userId: string): Promise<void> {
  await requestJson(`/api/admin/users/${encodeURIComponent(userId)}`, { method: "DELETE" });
}

export async function uploadImages(files: FileList): Promise<string[]> {
  const form = new FormData();
  Array.from(files).forEach((file) => form.append("files", file));
  const payload = await requestJson<{ images: { url: string }[] }>("/api/uploads", {
    method: "POST",
    body: form
  });
  return payload.images.map((image) => image.url);
}

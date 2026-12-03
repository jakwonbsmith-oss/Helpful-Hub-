import type { Actions } from "../../server/src/actions";

export type ApiRequest<T, K extends keyof T> = T[K] extends {
  handler: (ctx: any, args: infer A) => any;
}
  ? A
  : never;

export type ApiResponse<T, K extends keyof T> = T[K] extends {
  handler: (ctx: any, args: any) => Promise<infer R>;
}
  ? R
  : never;

type Client<T> = {
  [K in keyof T]: (args: ApiRequest<T, K>) => Promise<ApiResponse<T, K>>;
};

/** The session token saved with the signed-in user (see App's
    `hearth-auth-user` storage). Sent as `Authorization: Bearer <token>`
    with every call so the server knows whose household to serve. */
export function readSessionToken(): string | null {
  try {
    const raw = localStorage.getItem("hearth-auth-user");
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { sessionToken?: unknown };
    return typeof parsed.sessionToken === "string" ? parsed.sessionToken : null;
  } catch {
    return null;
  }
}

export const api = new Proxy({} as Client<typeof Actions>, {
  get(_target, prop: string) {
    return async (args: unknown) => {
      const token = readSessionToken();
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action: prop, args }),
      });
      const data = (await res.json()) as { result?: unknown; error?: string };
      if (res.status === 401) {
        throw new Error("Please sign in again.");
      }
      if (!res.ok || data.error) {
        throw new Error(data.error || "Request failed");
      }
      return data.result;
    };
  },
});

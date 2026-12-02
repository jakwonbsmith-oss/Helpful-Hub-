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

export const api = new Proxy({} as Client<typeof Actions>, {
  get(_target, prop: string) {
    return async (args: unknown) => {
      const res = await fetch("/api/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: prop, args }),
      });
      const data = (await res.json()) as { result?: unknown; error?: string };
      if (!res.ok || data.error) {
        throw new Error(data.error || "Request failed");
      }
      return data.result;
    };
  },
});

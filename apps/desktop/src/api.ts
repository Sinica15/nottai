import { PosClient } from "@pos/api-client";
import { QueryClient, useQuery } from "@tanstack/react-query";

export const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, retry: 1, refetchOnWindowFocus: false } } });
export let client: PosClient = new PosClient({ baseUrl: "http://localhost:8787", token: "" });
export const initClient = (baseUrl: string, token: string) => { client = new PosClient({ baseUrl, token }); return client; };

export const api = {
  get: <T,>(p: string) => client.request<T>("GET", p),
  post: <T,>(p: string, b: unknown = {}) => client.request<T>("POST", p, b),
  patch: <T,>(p: string, b: unknown = {}) => client.request<T>("PATCH", p, b),
  put: <T,>(p: string, b: unknown = {}) => client.request<T>("PUT", p, b),
  del: <T,>(p: string) => client.request<T>("DELETE", p),
};
export const useApi = <T,>(path: string, enabled = true) => useQuery({ queryKey: [path], queryFn: () => api.get<T>(path), enabled });
export const refresh = () => qc.invalidateQueries();

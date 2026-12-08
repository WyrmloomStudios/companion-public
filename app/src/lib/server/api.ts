import { env } from "$env/dynamic/private";

export function apiBase(): string {
  return (env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

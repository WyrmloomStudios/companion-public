import { createHmac } from "node:crypto";
import { env } from "$env/dynamic/private";

export function clientHeaders(
  getClientAddress: () => string,
): Record<string, string> {
  let address: string;
  try {

    address = getClientAddress();
  } catch {
    return {};
  }
  const secret = env.AUTH_SECRET?.trim();
  if (!secret || !address) return {};
  const sig = createHmac("sha256", secret)
    .update(`client:${address}`)
    .digest("base64url");
  return { "x-elsewhere-client": address, "x-elsewhere-client-sig": sig };
}

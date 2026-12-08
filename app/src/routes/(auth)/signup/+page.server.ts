import { apiBase } from "$lib/server/api";
import { clientHeaders } from "$lib/server/client";
import { fail, redirect } from "@sveltejs/kit";
import type { Actions } from "./$types";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const actions: Actions = {
  default: async ({ request, getClientAddress }) => {
    const formData = await request.formData();
    const email = String(formData.get("email") ?? "")
      .trim()
      .toLowerCase();
    const password = String(formData.get("password") ?? "");
    const confirmPassword = String(formData.get("confirmPassword") ?? "");
    const timezone = String(formData.get("timezone") ?? "UTC");
    const inviteCode = String(formData.get("inviteCode") ?? "").trim();

    if (!email) return fail(400, { error: "Enter your email." });
    if (!EMAIL_REGEX.test(email))
      return fail(400, { error: "Enter a valid email address." });
    if (password.length < 8)
      return fail(400, { error: "Password must be at least 8 characters." });
    if (password !== confirmPassword)
      return fail(400, { error: "Passwords do not match." });

    let apiResponse: Response;
    try {
      apiResponse = await fetch(`${apiBase()}/signup`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...clientHeaders(getClientAddress),
        },
        body: JSON.stringify({ email, password, timezone, inviteCode }),
      });
    } catch {
      return fail(502, {
        error: "Could not reach auth API. Try again in a moment.",
      });
    }

    if (!apiResponse.ok) {
      let message = "Signup failed.";
      try {
        const errorBody = (await apiResponse.json()) as {
          message?: string | string[];
        };
        const fromApi = errorBody?.message;
        if (Array.isArray(fromApi)) message = fromApi.join(", ");
        else if (typeof fromApi === "string" && fromApi.trim())
          message = fromApi;
      } catch {

      }
      return fail(apiResponse.status, { error: message });
    }

    redirect(303, "/login?registered=1");
  },
};

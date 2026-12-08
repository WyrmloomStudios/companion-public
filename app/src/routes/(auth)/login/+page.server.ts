import { apiBase } from "$lib/server/api";
import { clientHeaders } from "$lib/server/client";
import { signSession } from "$lib/server/session";
import { fail, redirect } from "@sveltejs/kit";
import type { Actions } from "./$types";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const actions: Actions = {
  default: async ({ request, cookies, getClientAddress }) => {
    const formData = await request.formData();
    const email = String(formData.get("email") ?? "")
      .trim()
      .toLowerCase();
    const password = String(formData.get("password") ?? "");

    if (!email || !password) {
      return fail(400, { error: "Enter your email and password." });
    }

    if (!EMAIL_REGEX.test(email)) {
      return fail(400, { error: "Enter a valid email address." });
    }

    let apiResponse: Response;
    try {
      apiResponse = await fetch(`${apiBase()}/login`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...clientHeaders(getClientAddress),
        },
        body: JSON.stringify({ email, password }),
      });
    } catch {
      return fail(502, {
        error: "Could not reach auth API. Try again in a moment.",
      });
    }

    if (!apiResponse.ok) {
      let message = "Login failed.";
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

    const user = (await apiResponse.json()) as {
      id: string;
      email: string;
      timezone: string;
    };

    cookies.set(
      "session",
      signSession({
        id: user.id,
        email: user.email,
        timezone: user.timezone ?? "UTC",
      }),
      {
        path: "/",
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 60 * 60 * 24 * 7,
      },
    );

    redirect(303, "/");
  },
};

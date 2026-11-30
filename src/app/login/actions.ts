"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, sessionCookie } from "@/lib/auth";
import { clientKey } from "@/lib/client-ip";
import { safeNextPath } from "@/lib/next-path";
import { createRateLimiter } from "@/lib/rate-limit";
import { passwordMatches } from "@/lib/session";

const limiter = createRateLimiter({ max: 5, windowMs: 15 * 60 * 1000 });

export type LoginState = { error?: string } | undefined;

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const housePassword = process.env.HOUSE_PASSWORD;
  if (!housePassword) throw new Error("HOUSE_PASSWORD is not set");

  const caller = clientKey(await headers());
  if (limiter.isBlocked(caller)) {
    return { error: "Too many attempts. Try again in 15 minutes." };
  }

  const attempt = String(formData.get("password") ?? "");
  if (!passwordMatches(attempt, housePassword)) {
    limiter.recordFailure(caller);
    return { error: "Wrong password." };
  }

  (await cookies()).set(sessionCookie(null));
  redirect(safeNextPath(formData.get("next")));
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

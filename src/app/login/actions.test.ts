import { beforeEach, describe, expect, it, vi } from "vitest";

// The login action's rate limit, with Next's request headers and cookies swapped for fakes.
// The limiter lives in the module, so each test loads a fresh copy.

const request = vi.hoisted(() => ({ headers: new Headers() }));

vi.mock("next/headers", () => ({
  headers: async () => request.headers,
  cookies: async () => ({ set: () => {}, delete: () => {} }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/auth", () => ({ SESSION_COOKIE: "house_session", sessionCookie: () => ({}) }));

const BLOCKED = "Too many attempts. Try again in 15 minutes.";

async function loadLogin() {
  vi.resetModules();
  return (await import("./actions")).login;
}

function attempt(login: Awaited<ReturnType<typeof loadLogin>>, headers: Record<string, string>, password = "wrong") {
  request.headers = new Headers(headers);
  const form = new FormData();
  form.set("password", password);
  return login(undefined, form);
}

describe("login rate limit", () => {
  beforeEach(() => {
    vi.stubEnv("HOUSE_PASSWORD", "open sesame");
  });

  it("keeps counting when the caller changes the first X-Forwarded-For entry on every try", async () => {
    const login = await loadLogin();
    for (let i = 0; i < 5; i++) {
      const result = await attempt(login, { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7`, "x-real-ip": "203.0.113.7" });
      expect(result).toEqual({ error: "Wrong password." });
    }
    const sixth = await attempt(login, { "x-forwarded-for": "10.0.0.99, 203.0.113.7", "x-real-ip": "203.0.113.7" }, "open sesame");
    expect(sixth).toEqual({ error: BLOCKED });
  });

  it("keeps separate counts for different X-Real-IP addresses", async () => {
    const login = await loadLogin();
    for (let i = 0; i < 5; i++) await attempt(login, { "x-real-ip": "203.0.113.7" });
    expect(await attempt(login, { "x-real-ip": "203.0.113.7" })).toEqual({ error: BLOCKED });
    expect(await attempt(login, { "x-real-ip": "198.51.100.4" })).toEqual({ error: "Wrong password." });
  });

  it("shares one count between all callers when there's no X-Real-IP, whatever X-Forwarded-For says", async () => {
    const login = await loadLogin();
    for (let i = 0; i < 5; i++) await attempt(login, { "x-forwarded-for": `10.0.0.${i}` });
    expect(await attempt(login, { "x-forwarded-for": "10.0.0.99" })).toEqual({ error: BLOCKED });
    expect(await attempt(login, {})).toEqual({ error: BLOCKED });
  });

  it("still lets the right password in under the limit", async () => {
    const login = await loadLogin();
    await expect(attempt(login, { "x-real-ip": "203.0.113.7" }, "open sesame")).rejects.toThrow("redirect /dashboard");
  });
});

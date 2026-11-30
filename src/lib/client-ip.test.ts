import { describe, expect, it } from "vitest";
import { SHARED_CLIENT_KEY, clientKey } from "./client-ip";

describe("clientKey", () => {
  it("uses X-Real-IP, which Railway's edge sets", () => {
    expect(clientKey(new Headers({ "x-real-ip": " 203.0.113.7 " }))).toBe("203.0.113.7");
  });

  it("ignores X-Forwarded-For, whose first entry the caller chooses", () => {
    const a = clientKey(new Headers({ "x-forwarded-for": "1.1.1.1, 203.0.113.7", "x-real-ip": "203.0.113.7" }));
    const b = clientKey(new Headers({ "x-forwarded-for": "2.2.2.2, 203.0.113.7", "x-real-ip": "203.0.113.7" }));
    expect(a).toBe(b);
  });

  it("falls back to one shared key without X-Real-IP", () => {
    expect(clientKey(new Headers({ "x-forwarded-for": "1.1.1.1" }))).toBe(SHARED_CLIENT_KEY);
    expect(clientKey(new Headers({ "x-real-ip": "  " }))).toBe(SHARED_CLIENT_KEY);
    expect(clientKey(new Headers())).toBe(SHARED_CLIENT_KEY);
  });
});

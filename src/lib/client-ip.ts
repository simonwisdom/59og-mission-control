// Which caller a request came from, for rate limiting.
//
// The site runs on Railway (*.up.railway.app, nothing in front). Railway's edge sets X-Real-IP
// to the caller's address and replaces any X-Real-IP the caller sent; its docs name it as the
// header "for identifying client's remote IP"
// (https://docs.railway.com/networking/public-networking/specs-and-limits). The first entry of
// X-Forwarded-For is whatever the caller wrote there, so it is never used.
//
// With no X-Real-IP (local dev, or a request that didn't come through the edge) every request
// shares one key, so the limit still holds instead of each made-up value getting its own count.
export const SHARED_CLIENT_KEY = "no-client-ip";

export function clientKey(head: Pick<Headers, "get">): string {
  return head.get("x-real-ip")?.trim() || SHARED_CLIENT_KEY;
}

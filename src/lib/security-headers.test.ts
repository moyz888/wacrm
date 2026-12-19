import { describe, expect, it } from "vitest";
import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import nextConfig from "../../next.config";

async function responseFor(host: string, path = "/inbox") {
  return unstable_getResponseFromNextConfig({
    url: `https://${host}${path}`,
    headers: { host },
    nextConfig,
  });
}

describe("CRM embedding security headers", () => {
  it.each(["/", "/login", "/inbox", "/settings", "/api/v1/contacts"])(
    "allows only the two exact Vincula parents on the CRM host: %s",
    async (path) => {
      const { headers } = await responseFor("crm.vincula.vip", path);

      expect(headers.get("content-security-policy")).toBe(
        "frame-ancestors https://vincula.vip https://costos-y-proformas-ec.gptzecay.chatgpt.site",
      );
      expect(headers.has("x-frame-options")).toBe(false);
      expect(headers.get("content-security-policy-report-only")).not.toContain(
        "frame-ancestors",
      );
      expect(headers.get("x-content-type-options")).toBe("nosniff");
      expect(headers.get("strict-transport-security")).toContain(
        "max-age=63072000",
      );
      expect(headers.get("permissions-policy")).toContain("microphone=(self)");
    },
  );

  it.each([
    "crm-whatssap-crm-whatssap-app.kidszc.easypanel.host",
    "vincula.vip",
    "crm.vincula.vip.attacker.example",
    "attacker-crm.vincula.vip",
    "crm-vincula-vip",
    "localhost",
  ])("keeps unapproved hosts non-embeddable: %s", async (host) => {
    const { headers } = await responseFor(host);

    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
  });

  it("preserves no-store for CRM API responses", async () => {
    const { headers } = await responseFor("crm.vincula.vip", "/api/v1/messages");
    expect(headers.get("cache-control")).toBe("no-store");
  });

  it("does not trust a forwarded host to enable embedding on the old origin", async () => {
    const host = "crm-whatssap-crm-whatssap-app.kidszc.easypanel.host";
    const { headers } = await unstable_getResponseFromNextConfig({
      url: `https://${host}/inbox`,
      headers: { host, "x-forwarded-host": "crm.vincula.vip" },
      nextConfig,
    });

    expect(headers.get("x-frame-options")).toBe("DENY");
    expect(headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
  });
});

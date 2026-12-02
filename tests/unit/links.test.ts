import { describe, expect, test } from "vitest";
import { checkSocialLink, mapUrl, SHARE_SERVICES, shareUrl } from "@/domain/links";

describe("PUB-18, PUB-19, BRD-7: links out of the portal", () => {
  test("PUB-18: a location links to a search on the chosen map service", () => {
    expect(mapUrl("openstreetmap", "Harbour Hall, 3 Quay Road")).toBe("https://www.openstreetmap.org/search?query=Harbour%20Hall%2C%203%20Quay%20Road");
    expect(mapUrl("google", "Bukit Timah")).toBe("https://www.google.com/maps/search/?api=1&query=Bukit%20Timah");
    expect(mapUrl("apple", "Bukit Timah")).toBe("https://maps.apple.com/?q=Bukit%20Timah");
  });

  test("PUB-19: share links carry the page's address and title, encoded, to each service's own share page", () => {
    const url = "https://volunteer.example.org/events/1/beach-clean-up";
    for (const s of SHARE_SERVICES) {
      const link = shareUrl(s, url, "Beach clean-up & picnic");
      expect(link).toMatch(s === "email" ? /^mailto:\?/ : /^https:\/\//);
      expect(link).toContain(encodeURIComponent(url).slice(0, 20));
      expect(link).not.toContain("& picnic");
    }
    expect(shareUrl("whatsapp", url, "Beach")).toBe(`https://wa.me/?text=${encodeURIComponent(`Beach ${url}`)}`);
  });

  test("BRD-7: social links must be https addresses, without credentials", () => {
    expect(checkSocialLink(" https://www.instagram.com/harbour ")).toBe("https://www.instagram.com/harbour");
    for (const bad of ["http://harbour.example", "javascript:alert(1)", "data:text/html,x", "harbour.example", "https://localhost", "https://a:b@harbour.example"]) {
      expect(checkSocialLink(bad)).toBeNull();
    }
  });
});

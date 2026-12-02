import type { SocialNetwork } from "@/data/schema";

// PUB-18, PUB-19, BRD-7: links out of the portal. Each is a plain link:
// the page loads nothing from these services, in keeping with the
// rule against outside scripts and tracking (AGENTS.md).

export type MapService = "openstreetmap" | "google" | "apple";

/** PUB-18: a search for the location on the map service the admins chose. */
export function mapUrl(service: MapService, location: string): string {
  const q = encodeURIComponent(location);
  switch (service) {
    case "google":
      return `https://www.google.com/maps/search/?api=1&query=${q}`;
    case "apple":
      return `https://maps.apple.com/?q=${q}`;
    default:
      return `https://www.openstreetmap.org/search?query=${q}`;
  }
}

export const SHARE_SERVICES = ["email", "whatsapp", "telegram", "facebook", "x", "linkedin"] as const;
export type ShareService = (typeof SHARE_SERVICES)[number];

/** PUB-19: a share link for a page, with its title. */
export function shareUrl(service: ShareService, url: string, title: string): string {
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  switch (service) {
    case "email":
      return `mailto:?subject=${t}&body=${encodeURIComponent(`${title}\n${url}`)}`;
    case "whatsapp":
      return `https://wa.me/?text=${encodeURIComponent(`${title} ${url}`)}`;
    case "telegram":
      return `https://t.me/share/url?url=${u}&text=${t}`;
    case "facebook":
      return `https://www.facebook.com/sharer/sharer.php?u=${u}`;
    case "x":
      return `https://x.com/intent/post?url=${u}&text=${t}`;
    case "linkedin":
      return `https://www.linkedin.com/sharing/share-offsite/?url=${u}`;
  }
}

/** BRD-7: only https addresses, so the footer never links to a script or another scheme. */
export function checkSocialLink(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:" || !url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export type { SocialNetwork };

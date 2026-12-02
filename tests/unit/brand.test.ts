import { describe, expect, test } from "vitest";
import { checkAccent, contrast, sniffLogo } from "@/domain/brand";

describe("BRD-2: readable colours", () => {
  test("BRD-2: contrast follows WCAG's formula", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  test("BRD-2: an accent must be readable on the page and under white text", () => {
    expect(checkAccent("#1f6f5c")).toBeNull();
    expect(checkAccent("#a0e0d0")).toBe("on-paper");
    expect(checkAccent("#2e8b57")).toBe("on-paper");
    expect(checkAccent("1f6f5c")).toBe("format");
    expect(checkAccent("red")).toBe("format");
  });
});

describe("BRD-1, BRD-3: logos", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]);
  const webp = new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8 ");

  test("BRD-1: PNG, JPEG and WebP are recognised by their bytes", () => {
    expect(sniffLogo(png)).toBe("image/png");
    expect(sniffLogo(jpeg)).toBe("image/jpeg");
    expect(sniffLogo(webp)).toBe("image/webp");
  });

  test("BRD-3: SVG and anything else are refused, whatever they claim to be", () => {
    expect(sniffLogo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'))).toBeNull();
    expect(sniffLogo(new TextEncoder().encode("GIF89a"))).toBeNull();
    expect(sniffLogo(new TextEncoder().encode("<html>"))).toBeNull();
  });
});

import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  // Server code only reads the key file and the database; nothing is
  // fetched from addresses users supply (HRD-5).
  // Home page photos may be up to 8 MB (BRD-5) and the logo 1 MB (BRD-1);
  // forms are otherwise small.
  experimental: { serverActions: { bodySizeLimit: "9mb" } },
  serverExternalPackages: ["pg", "pg-boss", "@node-rs/argon2", "nodemailer", "pdfkit"],
  // CRT-4: the certificates' fonts, read at run time.
  outputFileTracingIncludes: { "/**": ["./data/fonts/*"] },
};

export default withNextIntl(nextConfig);

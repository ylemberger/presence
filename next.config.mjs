/** @type {import('next').NextConfig} */
const isProd = process.env.NODE_ENV === "production";
const supabaseHost = process.env.NEXT_PUBLIC_SUPABASE_URL
  ? new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).host
  : "*.supabase.co";

const nextConfig = {
  experimental: {
    optimizePackageImports: ["@hebcal/core"],
    serverActions: {
      bodySizeLimit: "4mb",
    },
    serverComponentsExternalPackages: ["xlsx"],
  },
  async headers() {
    const securityHeaders = [
      { key: "X-Frame-Options", value: "SAMEORIGIN" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
    ];

    if (isProd) {
      securityHeaders.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
      securityHeaders.push({
        key: "Content-Security-Policy",
        value: [
          "default-src 'self'",
          `connect-src 'self' https://${supabaseHost} https://accounts.google.com`,
          "img-src 'self' data: blob: https://*.googleusercontent.com https://lh3.googleusercontent.com",
          "style-src 'self' 'unsafe-inline'",
          "script-src 'self' 'unsafe-inline'",
          "frame-src 'self'",
          "frame-ancestors 'self'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join("; "),
      });
    }

    return [{ source: "/(.*)", headers: securityHeaders }];
  },
};

export default nextConfig;

/** @type {import('next').NextConfig} */
const dev = process.env.NODE_ENV !== "production";
const backend = (process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:4000").replace(/\/+$/, "");
// Where encrypted files are uploaded to, if not the backend itself (Supabase Storage).
const files = process.env.NEXT_PUBLIC_MEDIA_ORIGIN || "";

/**
 * What the page may load and talk to. If somebody ever managed to put their
 * own script text into a page, it could still not send anything elsewhere.
 * (Next.js puts small inline scripts in its pages, so 'unsafe-inline' is needed
 * for scripts; connect-src is what keeps data in.)
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  `connect-src 'self' ${backend} ${backend.replace(/^http/, "ws")} ${files}${dev ? " ws://localhost:3000" : ""}`.trim(),
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export default {
  // Workspace packages are TypeScript source; Next compiles them.
  transpilePackages: ["@wpt/shared", "@wpt/crypto", "@wpt/messaging"],
  eslint: { ignoreDuringBuilds: true }, // CI runs ESLint itself
  poweredByHeader: false,
  devIndicators: false,
  webpack: (config) => {
    // Workspace packages write ".js" in their imports (Node style); the sources are ".ts".
    config.resolve.extensionAlias = { ...(config.resolve.extensionAlias || {}), ".js": [".ts", ".tsx", ".js"] };
    return config;
  },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "Content-Security-Policy", value: csp },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
      ],
    },
  ],
};

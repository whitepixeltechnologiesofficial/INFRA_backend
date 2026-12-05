// S4-B2 — Next.js config for the Sealine Web app.
/** @type {import('next').NextConfig} */
const nextConfig = {
  // Workspace packages are TypeScript source; Next compiles them.

  transpilePackages: ["@wpt/shared", "@wpt/crypto"],
  // CI already runs ESLint (pnpm run lint); don't run it twice during build.
  eslint: { ignoreDuringBuilds: true },
  // Workspace packages import their own files with ".js" endings (Node ESM
  // style). Map those back to the ".ts" sources for webpack.
  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias || {}),
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};
export default nextConfig;

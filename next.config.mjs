/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  // sharp is a native Node module — must stay outside webpack bundling
  // (Next.js 14 uses experimental.serverComponentsExternalPackages)
  experimental: {
    serverComponentsExternalPackages: ['sharp', 'pg'],
    // The records PDF reads its Geist fonts from disk (src/lib/food-safety/pdf-fonts.ts).
    outputFileTracingIncludes: {
      '/api/food-safety/records/**': [
        './node_modules/geist/dist/fonts/geist-sans/Geist-Regular.ttf',
        './node_modules/geist/dist/fonts/geist-sans/Geist-SemiBold.ttf',
        './node_modules/geist/dist/fonts/geist-sans/Geist-Bold.ttf',
        './node_modules/geist/dist/fonts/geist-mono/GeistMono-Regular.ttf',
      ],
    },
  },
};

export default nextConfig;
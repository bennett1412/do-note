/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
  redirects: () => {
    return [
      {
        source: "/",
        destination: "/auth",
        permanent: false,
      },
    ];
  },
  turbopack: {},
  experimental: {
    agentUpgrade: "security",
  },
};

export default nextConfig;

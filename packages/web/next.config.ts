import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  // Static export produces index.html, no server needed
  images: {
    unoptimized: true,
  },
};

export default nextConfig;

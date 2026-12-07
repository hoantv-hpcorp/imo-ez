import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Keep coding-agent instructions in the workspace's AGENTS.md.
  agentRules: false,
  experimental: { agentUpgrade: false },
  devIndicators: false,
};

export default nextConfig;

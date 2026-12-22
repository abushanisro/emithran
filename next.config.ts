import type { NextConfig } from 'next';

import { PROXY_CLIENT_MAX_BODY_BYTES } from './lib/server/body-limits';

const nextConfig: NextConfig = {
  reactStrictMode: true,

  output: 'standalone',

  images: {
    remotePatterns: [],
  },

  turbopack: {
    root: process.cwd(),
    resolveAlias: {
      '@aws-sdk/client-s3': './lib/shims/aws-sdk-client-s3.ts',
    },
  },

  experimental: {
    proxyClientMaxBodySize: PROXY_CLIENT_MAX_BODY_BYTES,
    optimizePackageImports: [
      'lucide-react',
      '@radix-ui/react-alert-dialog',
      '@radix-ui/react-avatar',
      '@radix-ui/react-checkbox',
      '@radix-ui/react-collapsible',
      '@radix-ui/react-dialog',
      '@radix-ui/react-dropdown-menu',
      '@radix-ui/react-label',
      '@radix-ui/react-popover',
      '@radix-ui/react-progress',
      '@radix-ui/react-select',
      '@radix-ui/react-separator',
      '@radix-ui/react-slot',
      '@radix-ui/react-switch',
      '@radix-ui/react-tabs',
      '@radix-ui/react-tooltip',
      '@tanstack/react-query',
      'framer-motion',
      'recharts',
      'date-fns',
    ],
  },

  webpack: (config) => {
    config.watchOptions = {
      ...config.watchOptions,
      ignored: ['**/node_modules/**', '**/backend/**', '**/.next/**', '**/.git/**'],
    };

    return config;
  },

  compress: true,

  poweredByHeader: false,
};

export default nextConfig;

import { defineConfig } from 'vitepress';

export default defineConfig({
  title: 'Kehto Runtime',
  description: 'Runtime packages for hosting sandboxed Nostr napplet applications.',
  base: process.env.VITEPRESS_BASE ?? '/',
  cleanUrls: true,
  lastUpdated: true,
  ignoreDeadLinks: [
    /api\/modules\//,
    /^\.\/\.\.\/api(?:\/|$)/,
    /^\.\/\.\.\/\.\.\/README(?:\.md)?$/,
    /^\.\/\.\.\/\.\.\/packages(?:\/|$)/,
    /^\.\/\.\.\/specs\/NIP-5D(?:\.md)?$/,
    /^\.\/\.\.\/\.planning\/research\/PITFALLS(?:\.md)?$/,
  ],
  themeConfig: {
    search: {
      provider: 'local',
    },
    nav: [
      { text: 'Start', link: '/' },
      { text: 'Alpha', link: '/alpha-status' },
      { text: 'Tutorials', link: '/tutorials/' },
      { text: 'How-tos', link: '/how-tos/' },
      { text: 'Packages', link: '/packages/' },
      { text: 'API', link: '/reference/api' },
    ],
    sidebar: [
      {
        text: 'Start',
        items: [
          { text: 'Overview', link: '/' },
          { text: 'Alpha Status', link: '/alpha-status' },
          { text: 'Content Strategy', link: '/strategy/content-strategy' },
          { text: 'Information Architecture', link: '/strategy/information-architecture' },
          { text: 'Maintenance', link: '/strategy/maintenance' },
        ],
      },
      {
        text: 'Concepts',
        items: [
          { text: 'Architecture', link: '/concepts/architecture' },
          { text: 'Runtime and Shell Boundaries', link: '/concepts/runtime-shell-boundaries' },
          { text: 'Capability Negotiation', link: '/concepts/capability-negotiation' },
          { text: 'Gateway Artifacts', link: '/concepts/gateway-artifacts' },
          { text: 'Napplet Web Cache Strategy', link: '/concepts/napplet-web-cache-strategy' },
        ],
      },
      {
        text: 'Tutorials',
        items: [
          { text: 'Tutorials', link: '/tutorials/' },
          { text: 'Minimal Host Shell', link: '/tutorials/minimal-host-shell' },
          { text: 'Runtime Implementation', link: '/tutorials/runtime-implementation' },
          { text: 'Napplet Integration', link: '/tutorials/napplet-integration' },
        ],
      },
      {
        text: 'How-tos',
        items: [
          { text: 'How-tos', link: '/how-tos/' },
          { text: 'Grant a Capability', link: '/how-tos/grant-capability' },
          { text: 'Register a Service', link: '/how-tos/register-service' },
          { text: 'Experimental NAP', link: '/how-tos/experimental-nap' },
          { text: 'Unsupported Requires', link: '/how-tos/unsupported-requires' },
          { text: 'Add a Reference Service', link: '/how-tos/add-reference-service' },
          { text: 'Paja Getting Started', link: '/how-tos/paja-getting-started' },
          { text: 'Use Paja Locally', link: '/how-tos/paja-local-authoring' },
          { text: 'Debug postMessage', link: '/how-tos/debug-postmessage' },
          { text: 'Verify Gateway Artifact', link: '/how-tos/verify-gateway-artifact' },
          { text: 'Implement Artifact Cache', link: '/how-tos/implement-napplet-artifact-cache' },
        ],
      },
      {
        text: 'Package Reference',
        items: [
          { text: 'Packages', link: '/packages/' },
          { text: '@kehto/acl', link: '/packages/acl' },
          { text: '@kehto/cli', link: '/packages/cli' },
          { text: '@kehto/conformance', link: '/packages/conformance' },
          { text: '@kehto/paja', link: '/packages/paja' },
          { text: '@kehto/firewall', link: '/packages/firewall' },
          { text: '@kehto/rate-limit', link: '/packages/rate-limit' },
          { text: '@kehto/runtime', link: '/packages/runtime' },
          { text: '@kehto/shell', link: '/packages/shell' },
          { text: '@kehto/services', link: '/packages/services' },
          { text: '@kehto/mocks', link: '/packages/mocks' },
          { text: '@kehto/nip', link: '/packages/nip' },
          { text: '@kehto/wm', link: '/packages/wm' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'API Reference', link: '/reference/api' },
          { text: 'Troubleshooting', link: '/guides/troubleshooting' },
          { text: 'Docs Site Runbook', link: '/guides/docs-site-runbook' },
        ],
      },
      {
        text: 'Policies',
        items: [
          { text: 'Policy Index', link: '/policies/' },
          { text: 'NIP-5D Conformance', link: '/policies/NIP-5D-CONFORMANCE' },
          { text: 'Runtime Resource Boundary', link: '/policies/SHELL-RESOURCE-POLICY' },
          { text: 'Resource Proxy', link: '/policies/RESOURCE-PROXY' },
        ],
      },
      {
        text: 'Migration Archive',
        items: [
          { text: 'NIP-5D Event Schema', link: '/migrations/NIP-5D-EVENT-SCHEMA' },
          { text: 'Archive Index', link: '/migrations/' },
          { text: 'Migration README', link: '/migrations/README' },
        ],
      },
    ],
  },
});

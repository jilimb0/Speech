/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Circular dependencies break modularity and build determinism.',
      from: {},
      to: {
        circular: true,
      },
    },
    {
      name: 'domain-no-ui-or-adapters',
      severity: 'error',
      comment:
        'GLOBAL-TS-03: Core domain must never import UI, bot adapters, apps, or CLI entrypoints.',
      from: {
        path: '^(packages/core|src/domain)/',
      },
      to: {
        path: '^(apps/|src/(ui|web|bot|cli|adapters)/)',
      },
    },
    {
      name: 'client-no-server-or-db',
      severity: 'error',
      comment: 'GLOBAL-TS-03: Client UI modules must never import server DB clients or Node fs.',
      from: {
        path: '^(apps/web|src/ui|src/components)/',
      },
      to: {
        path: '^(node_modules/(drizzle-orm|prisma|@prisma/client|pg|better-sqlite3)|node:sqlite|node:fs)',
      },
    },
    {
      name: 'no-orphans',
      severity: 'warn',
      comment: 'Flag unreachable source modules to keep dead code minimal.',
      from: {
        orphan: true,
        pathNot: [
          '(^|/)\\.[^/]+\\.(js|cjs|mjs|ts)$',
          '\\.d\\.ts$',
          '(^|/)tsconfig\\.json$',
          '\\.(test|spec)\\.[jt]sx?$',
          '^src/index\\.[jt]sx?$',
        ],
      },
      to: {},
    },
  ],
  options: {
    doNotFollow: {
      path: ['node_modules', 'dist', '.next', 'coverage'],
    },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default'],
    },
  },
};

// The arrows from docs/architecture/ARCHITECTURE.md, checked by `npm run lint:deps`.
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "web-imports-only-packages",
      comment: "web/ meets the rest of the repo only through packages/*.",
      severity: "error",
      from: { path: "^web/" },
      to: { path: "^(server|api|scripts|e2e)/" },
    },
    {
      name: "server-imports-only-api-and-chain",
      comment: "server/ and the Vercel function use packages/api and packages/chain, nothing else in the repo.",
      severity: "error",
      from: { path: "^(server|api)/" },
      to: { path: "^(web|scripts|e2e)/|^packages/(?!(api|chain)/)" },
    },
    {
      name: "nothing-imports-web",
      severity: "error",
      from: { pathNot: "^web/" },
      to: { path: "^web/" },
    },
    {
      name: "packages-import-nothing-in-the-repo",
      comment: "Each package under packages/ stands alone.",
      severity: "error",
      from: { path: "^packages/([^/]+)/" },
      to: { path: "^(server|web|api|scripts|e2e|packages)/", pathNot: "^packages/$1/" },
    },
    {
      name: "server-core-imports-no-adapter",
      comment:
        "Adapters (watch, feed, payout, ...) import the pure core (server/src/quake), never the reverse. " +
        "Add a new pure module to both patterns.",
      severity: "error",
      from: { path: "^server/src/(quake)/" },
      to: { path: "^server/src/", pathNot: "^server/src/(quake)/" },
    },
    {
      name: "no-fixtures-in-prod",
      comment: "Fixtures are for tests only (INV-7).",
      severity: "error",
      from: { pathNot: "(\\.test\\.tsx?$|/fixtures/|^e2e/)" },
      to: { path: "/fixtures/" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    // Build output (web/dist after `npm run build`) is not source: its chunks import each other.
    exclude: { path: "(^|/)dist/" },
    // Type-only imports count as dependencies too.
    tsPreCompilationDeps: true,
    tsConfig: { fileName: "tsconfig.json" },
    enhancedResolveOptions: {
      exportsFields: ["exports"],
      conditionNames: ["import", "default"],
    },
  },
};

import { defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'facees',
    compatibilityDate: '2026-12-30',
    // Assets-only Worker: `cf deploy web/dist` supplies the static site.
    domains: ['facees.ikziriv.com'],
    // Keep the <name>.<subdomain>.workers.dev URL alongside the custom domain.
    workersDev: true,
  },
})

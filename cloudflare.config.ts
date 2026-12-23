import { defineConfig, exports } from 'cf/config'

export default defineConfig(({ mode }) => {
  const host = process.env.STAGING_HOSTNAME
  const name = process.env.STAGING_WORKER_NAME
  if (mode === 'staging' && (!host || !name)) throw new Error('ステージング設定が不足しています')
  return {
    worker: {
      name: name || 'peaklapse-local',
      entrypoint: './worker/index.ts',
      compatibilityDate: '2026-12-23',
      workersDev: false,
      previewUrls: false,
      domains: mode === 'staging' && host ? [host] : [],
      assets: { runWorkerFirst: ['/api/*'] },
      exports: {
        ForecastCache: exports.durableObject({ storage: 'sqlite' }),
        ForecastBudget: exports.durableObject({ storage: 'sqlite' }),
      },
      // Invocation logs and traces can include complete URLs. Only log explicit events.
      observability: { enabled: true, logs: { enabled: true, invocationLogs: false } },
    },
  }
})

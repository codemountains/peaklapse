import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

// The hostname belongs in private Worker routing metadata only.
export function checkBuild(host, name, root = '.cloudflare/output/v1/workers/default') {
  const config = JSON.parse(readFileSync(join(root, 'worker.config.json'), 'utf8'))
  if (
    config.name !== name ||
    config.domains?.length !== 1 ||
    config.domains[0] !== host ||
    config.routes?.length ||
    config.workersDev !== false ||
    config.previewUrls !== false
  )
    throw new Error()
  const dir = join(root, 'assets')
  for (const file of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile() && readFileSync(join(file.parentPath, file.name)).includes(host)) throw new Error()
  }
}

// Access must already protect the dedicated hostname before cf creates its DNS record.
async function checkAccess(host, account, token, request) {
  async function list(resource) {
    const response = await request(
      `https://api.cloudflare.com/client/v4/accounts/${account}/access/${resource}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      },
    )
    if (!response.ok) throw new Error()
    const { success, result, result_info: page } = await response.json()
    // A partial list cannot rule out a path-specific bypass.
    if (!success || !Array.isArray(result) || page?.total_pages > 1 || page?.total_count > result.length)
      throw new Error()
    return result
  }

  const apps = await list('apps?per_page=1000')
  let appId
  for (const app of apps) {
    const destinations = app.destinations?.length
      ? app.destinations.filter((item) => item.type === 'public')
      : (app.self_hosted_domains?.length ? app.self_hosted_domains : [app.domain]).map((uri) => ({
          uri,
        }))
    for (const { uri, overrides } of destinations) {
      if (uri?.split('/')[0].toLowerCase() !== host) continue
      if (
        appId ||
        app.type !== 'self_hosted' ||
        uri.toLowerCase() !== host ||
        overrides?.length ||
        app.options_preflight_bypass
      )
        throw new Error()
      appId = app.id
    }
  }
  if (!appId) throw new Error()

  const policies = await list(`apps/${encodeURIComponent(appId)}/policies`)
  if (!policies.some((policy) => policy.decision === 'allow')) throw new Error()
  for (const policy of policies) {
    if (policy.decision === 'deny') continue
    if (
      policy.decision !== 'allow' ||
      !policy.include?.length ||
      policy.include.some((rule) => rule.everyone)
    )
      throw new Error()
  }
}

// Never expose CLI output, Cloudflare responses or exceptions in Actions logs.
export async function deploy(env, request = fetch, run = execFileSync, verify = checkBuild) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, ...buildEnv } = env
  const host = env.STAGING_HOSTNAME
  let stage = 'configuration'
  try {
    if (
      env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
      env.GITHUB_REF !== 'refs/heads/main' ||
      !token ||
      !/^[a-f0-9]{32}$/.test(account ?? '') ||
      !/^[a-z0-9][a-z0-9-]*$/.test(env.STAGING_WORKER_NAME ?? '') ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host ?? '') ||
      host.endsWith('.workers.dev')
    )
      return stage

    stage = 'build'
    run('pnpm', ['build:staging'], { env: buildEnv, stdio: 'ignore' })
    stage = 'build verification'
    verify(host, env.STAGING_WORKER_NAME)
    const deployArgs = ['exec', 'cf', 'deploy', '--prebuilt']
    stage = 'dry run'
    run('pnpm', [...deployArgs, '--dry-run'], { env: buildEnv, stdio: 'ignore' })
    stage = 'Cloudflare Access'
    await checkAccess(host, account, token, request)
    stage = 'deploy'
    run('pnpm', deployArgs, { env, stdio: 'ignore' })
    return null
  } catch {
    return stage
  }
}

if (import.meta.main) {
  const failure = await deploy(process.env)
  if (failure) {
    console.error(`Staging deployment stopped during ${failure}. See STAGING.md.`)
    process.exitCode = 1
  }
}

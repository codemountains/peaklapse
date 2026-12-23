import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { checkBuild, deploy } from '../scripts/deploy-staging.mjs'

const env = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  GITHUB_REF: 'refs/heads/main',
  CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32),
  CLOUDFLARE_API_TOKEN: 'test-secret',
  STAGING_WORKER_NAME: 'dummy-worker',
  STAGING_HOSTNAME: 'test.invalid',
}
const destination = { type: 'public', uri: env.STAGING_HOSTNAME }
const app = { type: 'self_hosted', id: 'id', destinations: [destination] }
const allow = { decision: 'allow', include: [{ email: { email: 'test@example.invalid' } }] }

async function simulate({ vars, apps = [app], policies = [allow], pages = 1, failDeploy } = {}) {
  const calls = []
  const request = async (url, options) => {
    assert.equal(new URL(url).origin, 'https://api.cloudflare.com')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer test-secret')
    const result = url.endsWith('/apps/id/policies') ? policies : apps
    return Response.json({ success: true, result, result_info: { total_pages: pages } })
  }
  const run = (file, args, options) => {
    calls.push({ command: [file, ...args].join(' '), ...options })
    if (failDeploy && options.env.CLOUDFLARE_API_TOKEN)
      throw new Error(`${env.STAGING_HOSTNAME} ${env.CLOUDFLARE_API_TOKEN}`)
  }
  return { failed: await deploy({ ...env, ...vars }, request, run, () => {}), calls }
}

test('配信ホストの違い、別の公開経路、ブラウザ資産へのホスト名混入を検出する', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'output-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'assets/js'), { recursive: true })
  const name = env.STAGING_WORKER_NAME
  const host = env.STAGING_HOSTNAME
  const config = { name, domains: [host], workersDev: false, previewUrls: false }
  const verify = (options = {}) => {
    writeFileSync(join(dir, 'worker.config.json'), JSON.stringify({ ...config, ...options }))
    checkBuild(host, name, dir)
  }
  verify()
  assert.throws(() => verify({ domains: ['other.invalid'] }))
  assert.throws(() => verify({ workersDev: true }))
  assert.throws(() => verify({ previewUrls: true }))
  writeFileSync(join(dir, 'assets/js/index.js'), host)
  assert.throws(() => verify())
})

test('手動実行で Access を確認し、ビルド済みの同じ版だけを配信する', async () => {
  const { failed, calls } = await simulate()
  assert.equal(failed, null)
  assert.deepEqual(
    calls.map((c) => c.command),
    ['pnpm build:staging', 'pnpm exec cf deploy --prebuilt --dry-run', 'pnpm exec cf deploy --prebuilt'],
  )
  assert.ok(calls.every((c) => c.stdio === 'ignore'))
  for (const call of calls.slice(0, 2)) {
    assert.equal(call.env.CLOUDFLARE_API_TOKEN, undefined)
    assert.equal(call.env.CLOUDFLARE_ACCOUNT_ID, undefined)
  }
})

test('main 以外・自動起動・設定漏れ・パス付きホスト名では起動しない', async () => {
  for (const vars of [
    { GITHUB_REF: 'refs/heads/dev' },
    { GITHUB_EVENT_NAME: 'push' },
    { CLOUDFLARE_API_TOKEN: '' },
    { STAGING_HOSTNAME: 'test.invalid/path' },
  ])
    assert.deepEqual(await simulate({ vars }), { failed: 'configuration', calls: [] })
})

test('ホスト全体の保護を確認できなければ配信しない', async () => {
  for (const scenario of [
    { apps: [] },
    { apps: [{ ...app, destinations: [{ ...destination, uri: 'test.invalid/api' }] }] },
    { apps: [app, { ...app, destinations: [{ ...destination, uri: 'test.invalid/files' }] }] },
    { apps: [{ ...app, destinations: [{ ...destination, overrides: [{ behavior: 'public' }] }] }] },
    { pages: 2 },
    { policies: [] },
    { policies: [allow, { decision: 'bypass' }] },
    { policies: [{ decision: 'allow', include: [{ everyone: {} }] }] },
  ]) {
    const { failed, calls } = await simulate(scenario)
    assert.equal(failed, 'Cloudflare Access')
    assert.ok(calls.every((call) => !call.env.CLOUDFLARE_API_TOKEN))
  }
})

test('デプロイの例外に含まれるホスト名やトークンを返さない', async () => {
  const { failed } = await simulate({ failDeploy: true })
  assert.equal(failed, 'deploy')
})

test('ビルドが失敗しても標準出力・標準エラー・例外に含まれる実値を表示しない', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'staging-test-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const command = join(dir, 'pnpm')
  writeFileSync(command, '#!/bin/sh\necho "$STAGING_HOSTNAME"\necho "$STAGING_HOSTNAME" >&2\nexit 1\n')
  chmodSync(command, 0o700)
  const result = spawnSync(process.execPath, ['scripts/deploy-staging.mjs'], {
    env: { ...env, PATH: dir },
    encoding: 'utf8',
  })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.equal(result.stderr.trim(), 'Staging deployment stopped during build. See STAGING.md.')
})

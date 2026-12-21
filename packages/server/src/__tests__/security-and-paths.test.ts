import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { resolveSafeImagePath, getDefaultDataDir } from '../paths.js'
import { buildSdkEnv } from '../llm/sdk-client.js'

test('resolveSafeImagePath allows valid image files inside allowed roots', () => {
  const roots = ['/tmp/kywoo-test-root/images', '/tmp/kywoo-test-root/cache']
  const ok = resolveSafeImagePath('/tmp/kywoo-test-root/images/sess-1/0.png', roots)
  assert.equal(ok, path.resolve('/tmp/kywoo-test-root/images/sess-1/0.png'))
})

test('resolveSafeImagePath blocks ../ path traversal attempts', () => {
  const roots = ['/tmp/kywoo-test-root/images']
  const traversal = resolveSafeImagePath('/tmp/kywoo-test-root/images/../../../etc/passwd', roots)
  assert.equal(traversal, null)

  const traversalPng = resolveSafeImagePath('/tmp/kywoo-test-root/images/../../secret.png', roots)
  assert.equal(traversalPng, null)
})

test('resolveSafeImagePath blocks non-image extensions and relative paths', () => {
  const roots = ['/tmp/kywoo-test-root/images']
  assert.equal(resolveSafeImagePath('/tmp/kywoo-test-root/images/secret.env', roots), null)
  assert.equal(resolveSafeImagePath('relative/path.png', roots), null)
})

test('getDefaultDataDir respects KYWOO_DATA_DIR override', () => {
  const prev = process.env.KYWOO_DATA_DIR
  process.env.KYWOO_DATA_DIR = '/tmp/custom-kywoo-data'
  try {
    assert.equal(getDefaultDataDir(), path.resolve('/tmp/custom-kywoo-data'))
  } finally {
    if (prev === undefined) delete process.env.KYWOO_DATA_DIR
    else process.env.KYWOO_DATA_DIR = prev
  }
})

test('buildSdkEnv supports both API key (auto) and explicit OAuth mode', () => {
  const autoWithKey = buildSdkEnv({
    ANTHROPIC_API_KEY: 'sk-ant-example-placeholder',
    KYWOO_AUTH_MODE: 'auto',
  })
  assert.equal(autoWithKey.ANTHROPIC_API_KEY, 'sk-ant-example-placeholder')
  assert.equal(autoWithKey.KYWOO_SPAWNED, '1')

  const oauthForced = buildSdkEnv({
    ANTHROPIC_API_KEY: 'sk-ant-example-placeholder',
    KYWOO_AUTH_MODE: 'oauth',
  })
  assert.equal(oauthForced.ANTHROPIC_API_KEY, undefined)
  assert.equal(oauthForced.KYWOO_SPAWNED, '1')
})

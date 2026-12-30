import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const json = path => JSON.parse(readFileSync(path, 'utf8'))
const { id, name, description, publisher, version, permissions, source } = json('manifest.json')
const lock = json('package-lock.json')
const tag = 'v' + version
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/)
assert.equal(json('package.json').version, version, 'package.json version mismatch')
assert.equal(lock.version, version, 'package-lock.json version mismatch')
assert.equal(lock.packages[''].version, version, 'Lockfile root version mismatch')
if (process.env.GITHUB_EVENT_NAME === 'push') {
  assert.equal(process.env.GITHUB_REF, 'refs/tags/' + tag, 'Tag must match manifest.json')
  assert.equal(source, 'https://github.com/' + process.env.GITHUB_REPOSITORY)
}
if (process.argv.includes('--check')) {
  console.log('Validated ' + tag)
  process.exit(0)
}

const base = id + '-' + version + '-universal'
const file = base + '.dbxp'
const artifact = json('dist/' + base + '.artifact.json')
const bytes = readFileSync('dist/' + file)
const head = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.equal(artifact.target, 'universal')
assert.equal(artifact.url, file)
assert.equal(artifact.source.revision, head, 'Package must be built from HEAD')
assert.equal(artifact.source.dirty, false, 'Build from a clean checkout')
assert.equal(artifact.size, bytes.length)
assert.equal(artifact.sha256, createHash('sha256').update(bytes).digest('hex'))

const url = source + '/releases/download/' + tag + '/' + file
const candidates = {
  plugin: { id, name, description, publisher, version, permissions },
  artifacts: [{ ...artifact, url }],
}
writeFileSync('dist/release-candidates.json', JSON.stringify(candidates, null, 2) + '\n')
console.log('Verified', file, artifact.sha256)

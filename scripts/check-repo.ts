// Checks the repository against the Claude plugin directory's automated rules
// (https://claude.com/docs/plugins/pre-submission-checklist) that a plain
// `claude plugin validate` does not cover. Run with `npm run check`.

import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync } from 'node:fs'
import { basename } from 'node:path'

const problems: string[] = []
const fail = (msg: string) => problems.push(msg)

const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)

// File count and size limits: more than 512 files, or any non-image file over 256 KiB, is held for a reviewer.
if (files.length > 512) fail(`${files.length} files; the directory allows at most 512.`)

const IMAGE = /\.(png|jpe?g|gif|webp|svg|woff2?|ttf|otf)$/i
const ALLOWED_BINARY = /\.(png|jpe?g|gif|webp|woff2?|ttf|otf)$/i
const SYSTEM_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini'])
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i
const lowerSeen = new Map<string, string>()

for (const file of files) {
  const stat = lstatSync(file, { throwIfNoEntry: false })
  if (!stat) continue
  if (stat.isSymbolicLink()) fail(`${file}: symbolic links are not accepted.`)
  // The generated server bundle (dist/server.mjs) is knowingly over 256 KiB, which holds a version for a
  // reviewer; the hard limit for any file is 5 MiB.
  if (file === 'dist/server.mjs') {
    if (stat.size > 5 * 1024 * 1024) fail(`${file}: ${(stat.size / 1024 / 1024).toFixed(1)} MiB, over the 5 MiB limit.`)
  } else if (!IMAGE.test(file) && stat.size > 256 * 1024) fail(`${file}: ${(stat.size / 1024).toFixed(0)} KiB, over the 256 KiB limit.`)

  for (const part of file.split('/')) {
    if (SYSTEM_FILES.has(part) || part === '__MACOSX') fail(`${file}: system file must not be committed.`)
    if (/[:<>"|?*]/.test(part) || /[. ]$/.test(part) || WINDOWS_DEVICE.test(part)) fail(`${file}: name is not valid on Windows.`)
  }
  const lower = file.toLowerCase()
  if (lowerSeen.has(lower)) fail(`${file} and ${lowerSeen.get(lower)} differ only by case.`)
  lowerSeen.set(lower, file)

  if (!ALLOWED_BINARY.test(file)) {
    const content = readFileSync(file)
    if (content.includes(0)) fail(`${file}: binary file; only text, images and fonts are accepted.`)
  }
  if (['.npmrc', 'bunfig.toml', 'uv.toml', '.yarnrc', '.yarnrc.yml'].includes(basename(file))) {
    fail(`${file}: package-manager config that can change the registry is not allowed.`)
  }
}

// .gitattributes must not use export-ignore / export-subst / filters.
for (const file of files.filter((f) => basename(f) === '.gitattributes')) {
  if (/export-ignore|export-subst|filter=/.test(readFileSync(file, 'utf8'))) fail(`${file}: export-ignore, export-subst and filter= are not allowed.`)
}

// README: at least 40 words outside code blocks, and a Privacy Policy section.
const readme = readFileSync('README.md', 'utf8')
const words = readme.replace(/```[\s\S]*?```/g, '').split(/\s+/).filter(Boolean).length
if (words < 40) fail(`README.md has ${words} words outside code blocks; at least 40 are required.`)
if (!/^#+\s*Privacy Policy/im.test(readme)) fail('README.md needs a "Privacy Policy" section.')

// Versions must agree.
const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
const manifest = JSON.parse(readFileSync('.claude-plugin/plugin.json', 'utf8')) as { version: string; name: string }
const versionTs = /VERSION = '([^']+)'/.exec(readFileSync('src/version.ts', 'utf8'))?.[1]
if (pkg.version !== manifest.version || manifest.version !== versionTs) {
  fail(`Versions differ: package.json ${pkg.version}, plugin.json ${manifest.version}, src/version.ts ${versionTs}.`)
}

// Dependencies must be pinned to exact versions.
for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.devDependencies })) {
  if (!/^\d+\.\d+\.\d+$/.test(range)) fail(`package.json: dependency ${name} must be pinned to an exact version, not "${range}".`)
}

// No hard-coded secrets outside the documented public app identifiers.
const SECRET = /(api[_-]?hash|token|secret|password)\s*[:=]\s*['"][0-9a-f]{16,}['"]/i
for (const file of files.filter((f) => /\.(ts|js|json|md)$/.test(f) && f !== 'package-lock.json')) {
  const text = readFileSync(file, 'utf8')
  for (const line of text.split('\n')) {
    if (SECRET.test(line)) fail(`${file}: looks like a hard-coded credential: ${line.trim().slice(0, 80)}`)
  }
}

if (problems.length) {
  console.error(`Repository check failed:\n- ${problems.join('\n- ')}`)
  process.exit(1)
}
console.log(`Repository check passed (${files.length} files).`)

// Bundles the MCP server and its npm dependencies into dist/server.mjs.
//
// Why: Claude Desktop and Cowork run a plugin's local MCP server straight from
// the plugin files, without installing npm dependencies, so the server must be
// self-contained. The bundle is not minified, keeps names and comments of our
// own code, and lists every bundled package with its license at the end.
//
//   npm run build          write dist/server.mjs
//   npm run build -- --check   fail if dist/server.mjs is out of date (CI)

import { readFileSync, writeFileSync } from 'node:fs'

import { build } from 'esbuild'

const OUT = 'dist/server.mjs'
const check = process.argv.includes('--check')

const result = await build({
  entryPoints: ['src/server.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  minify: false,
  keepNames: true,
  legalComments: 'eof',
  charset: 'utf8',
  write: false,
  logLevel: 'warning',
  banner: {
    js: [
      '// GENERATED FILE: do not edit. Built by scripts/build.ts (`npm run build`) from src/ and the',
      '// exact npm packages pinned in package-lock.json. The readable source is in src/; licenses of',
      '// the bundled packages are at the end of this file.',
      // Some bundled CommonJS packages call require(); give the ES module one.
      "import { createRequire as __createRequire } from 'node:module';",
      'const require = __createRequire(import.meta.url);',
    ].join('\n'),
  },
})

const code = result.outputFiles[0]!.text
if (check) {
  let current = ''
  try {
    current = readFileSync(OUT, 'utf8')
  } catch {
    // Missing counts as out of date.
  }
  if (current !== code) {
    console.error(`${OUT} is out of date. Run \`npm run build\` and commit the result.`)
    process.exit(1)
  }
  console.log(`${OUT} is up to date.`)
} else {
  writeFileSync(OUT, code)
  console.log(`Wrote ${OUT} (${(code.length / 1024 / 1024).toFixed(2)} MB).`)
}

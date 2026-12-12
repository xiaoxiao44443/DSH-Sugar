'use strict';

// The upstream public entry imports its process primitives from a private,
// content-hashed chunk. Read that exact import, never the first matching file.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const required = ['bindManagedProcess', 'validateSubprocessSpec', 'spawnSubprocess'];

function resolveRunner(source) {
  const imports = [...source.matchAll(/^\s*import\s*\{([^{}]+)\}\s*from\s*["']\.\/(runner-launch-[\w-]+\.js)["']/gm)];
  if (imports.length !== 1) throw Error('Expected a single DSH runner-launch import in dsh-subprocess-local/lib/index.js');
  const [, names, file] = imports[0];
  const bindings = {};
  for (const item of names.split(',')) {
    const [alias, local = alias] = item.trim().split(/\s+as\s+/);
    if (!required.includes(local)) continue;
    if (!/^[A-Za-z_$][\w$]*$/.test(alias) || Object.hasOwn(bindings, local)) {
      throw Error('Invalid or duplicate DSH runner binding: ' + local);
    }
    bindings[local] = alias;
  }
  for (const name of required) {
    if (!Object.hasOwn(bindings, name)) throw Error('Missing DSH runner import: ' + name);
  }
  return {file, bindings};
}

function generate(library) {
  const {file, bindings} = resolveRunner(fs.readFileSync(path.join(library, 'index.js'), 'utf8'));
  const runner = require(path.join(library, file));
  for (const [name, alias] of Object.entries(bindings)) {
    if (typeof runner[alias] !== 'function' || runner[alias].name !== name) {
      throw Error('Invalid DSH runner export ' + file + ': ' + alias + ' for ' + name);
    }
  }
  if (typeof require(path.join(library, 'index.js')).LocalSubprocessRuntime?.prototype.spawnTerminal !== 'function') {
    throw Error('Missing DSH LocalSubprocessRuntime.spawnTerminal');
  }
  return [
    "'use strict';",
    '// Generated from the bundled dsh-subprocess-local entry by prepare-process-runner.cjs.',
    'module.exports = function loadRunner(library) {',
    '  const runner = require(require("node:path").join(library, ' + JSON.stringify(file) + '));',
    '  return {',
    ...required.map(name => '    ' + name + ': runner[' + JSON.stringify(bindings[name]) + '],'),
    '  };',
    '};', ''
  ].join('\n');
}

function prepare(packages, output) {
  // Mirror ProjectUserland's layout. A missing transitive dependency in the
  // extracted project subset must fail the build even if the full host has it.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sugar-process-'));
  try {
    const scoped = path.join(root, 'node_modules', '@deepseek-ai');
    fs.cpSync(packages, scoped, {recursive: true});
    const source = generate(path.join(scoped, 'dsh-subprocess-local', 'lib'));
    fs.mkdirSync(path.dirname(output), {recursive: true});
    fs.writeFileSync(output, source);
  } finally {
    fs.rmSync(root, {recursive: true, force: true, maxRetries: 3});
  }
}

if (require.main === module) prepare(process.argv[2], process.argv[3]);
module.exports = {resolveRunner, generate};

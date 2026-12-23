const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.join(__dirname, '../..');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });

// A release is `git archive HEAD` (scripts/deploy-release.js). export-ignore in
// .gitattributes decides what it leaves out, and a pattern that is too wide
// would stop a deploy in preflight or, for the documentation pages that
// migrations read, after the switch.
function exportIgnored(paths) {
  const output = git('check-attr', 'export-ignore', '--', ...paths);
  return Object.fromEntries(output.trim().split('\n').map(line => {
    const [, file, value] = line.match(/^(.*): export-ignore: (.*)$/);
    return [file, value.trim() === 'set'];
  }));
}

test('the release archive keeps every path the running release reads and leaves developer folders out', (t) => {
  try { git('rev-parse', '--is-inside-work-tree'); } catch { t.skip('not a git checkout'); return; }
  const runtime = ['server.js', 'package.json', 'package-lock.json', 'src', 'src/db/migrations', 'public', 'public/index.html',
    'scripts', 'scripts/deploy-release.js', 'services', 'services/combat-lab', 'deploy', 'docs', 'docs/documentation',
    'docs/documentation/pages.json', 'docs/documentation/ru/changelog.md', 'update_tgtv-ts.sh'];
  const developer = ['design', 'review', 'test', '.github'];
  const attributes = exportIgnored([...runtime, ...developer]);
  for (const file of runtime) assert.equal(attributes[file], false, `${file} must stay in the release`);
  for (const file of developer) assert.equal(attributes[file], true, `${file} is not part of a release`);
});

// Runs before `npm publish`. Writes down the fingerprint of every file in every release, so
// `ng add kodon` can tell a file someone has edited from one that's only old.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import fingerprint from '../schematics/ng-add/fingerprint.js';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const lines = (text) => text.split('\n').filter(Boolean);

const tags = lines(git('tag', '--list', 'v*'));
if (!tags.length) throw new Error('No release tags here. Run `git fetch --tags` first.');

const releases = {};
for (const tag of tags) {
  releases[tag.slice(1)] = Object.fromEntries(
    lines(git('ls-tree', '--name-only', tag, 'src/lib/')).map((path) => [basename(path), fingerprint(git('show', `${tag}:${path}`))]),
  );
}

writeFileSync(new URL('../schematics/ng-add/releases.json', import.meta.url), JSON.stringify(releases, null, 2) + '\n');
console.log(`Wrote down ${tags.length} releases, up to ${tags.at(-1)}.`);

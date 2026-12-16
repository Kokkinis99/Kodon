// @ts-check
/**
 * `ng add kodon`: copies Kōdon's files into the project, installs what they need and adds
 * provideKodonToast(). Run it again and it updates the files, unless that would undo your changes.
 *
 * It has no dependencies: "encapsulation" in collection.json makes the Angular CLI hand over
 * its own copies of @angular-devkit and @schematics.
 */
const { existsSync, readdirSync, readFileSync } = require('node:fs');
const { join, posix } = require('node:path');
const { SchematicsException, callRule } = require('@angular-devkit/schematics');
const { NodePackageInstallTask, RunSchematicTask } = require('@angular-devkit/schematics/tasks');
const { addRootProvider, readWorkspace } = require('@schematics/angular/utility');
const { createDefaultPath } = require('@schematics/angular/utility/workspace');
const fingerprint = require('./fingerprint');

const PACKAGE = join(__dirname, '../..');
const SOURCE = join(PACKAGE, 'src/lib');
/** Projects get the versions Kōdon itself is developed with. */
const { version, devDependencies: tested } = require('../../package.json');
/** The fingerprint of every file in every release. Written by scripts/releases.mjs. */
const released = existsSync(join(__dirname, 'releases.json')) ? require('./releases.json') : {};

/** @param {{ project: string, path?: string, overwrite?: boolean }} options */
exports.ngAdd = (options) => async (tree, context) => {
  const manifest = tree.readJson('/package.json');
  const [angular] = versionOf(tree, manifest, '@angular/core');
  if (!angular) throw new SchematicsException(`Couldn't find Angular in package.json. Nothing was changed.`);
  if (angular < 21) {
    throw new SchematicsException(`Kōdon needs Angular 21 or later, and this project has ${angular}. Nothing was changed.`);
  }
  const [major, minor] = versionOf(tree, manifest, 'ng-primitives');
  if (major === 0 && minor < 131) {
    throw new SchematicsException(
      `Kōdon needs ng-primitives 0.131 or later, and this project has 0.${minor}. Update it, then run this again. Nothing was changed.`,
    );
  }

  const project = (await readWorkspace(tree)).projects.get(options.project);
  if (!project) throw new SchematicsException(`There's no project called "${options.project}". Nothing was changed.`);
  const isLibrary = project.extensions['projectType'] === 'library';
  const base = await createDefaultPath(tree, options.project); // src/app, or src/lib in a library

  const found = findKodon(tree, posix.dirname(base));
  if (found.service && posix.basename(found.service) !== 'toast.service.ts') {
    throw new SchematicsException(
      `Kōdon is already here, in ${found.service.slice(1)}. Its files have other names now, so this can't update them. Nothing was changed.`,
    );
  }
  const home = posix.join('/', options.path?.replace(/\\/g, '/') ?? found.home ?? posix.join(base, 'kodon'));
  if (found.home && found.home !== home) {
    throw new SchematicsException(`Kōdon is already in ${found.home.slice(1)}. Leave out --path to update it there. Nothing was changed.`);
  }

  const isFirst = !found.home;
  const files = copyFiles(tree, home, options.overwrite);
  const install = addPackages(tree, context, manifest, angular);
  // A library has no app config, so the first time it's told where the provider goes.
  const isProvided = isLibrary ? !isFirst : found.provided || (await addProvider(tree, context, options.project, home));

  // Printed by a task of its own, so it comes after the list of files and the install.
  const message = report(files, home, { isFirst, isLibrary, isProvided });
  context.addTask(new RunSchematicTask(PACKAGE, 'say', { message }), install && [install]);
};

/** @param {{ message: string }} options */
exports.say = ({ message }) => (_, context) => context.logger.info(message);

/** The installed version, or else the one package.json asks for: "^22.3.0" is [22, 3, 0]. */
function versionOf(tree, manifest, name) {
  const installed = `/node_modules/${name}/package.json`;
  const text = tree.exists(installed)
    ? tree.readJson(installed).version
    : { ...manifest.devDependencies, ...manifest.dependencies }[name];
  return (text?.match(/\d+/g) ?? []).map(Number);
}

/** Where Kōdon already is, and whether the app provides it. */
function findKodon(tree, root) {
  /** @type {string | undefined} */
  let service;
  const providers = [];
  for (const file of typescriptFiles(tree.getDir(root))) {
    const text = tree.read(file)?.toString() ?? '';
    if (/\bclass KodonToast\b/.test(text)) service = file;
    if (/\bprovideKodonToast\(/.test(text)) providers.push(file);
  }
  const home = service && posix.dirname(service);
  return { service, home, provided: providers.some((file) => posix.dirname(file) !== home) };
}

function* typescriptFiles(folder) {
  for (const name of folder.subfiles) if (name.endsWith('.ts')) yield posix.join(folder.path, name);
  for (const name of folder.subdirs) {
    if (name !== 'node_modules' && !name.startsWith('.')) yield* typescriptFiles(folder.dir(name));
  }
}

/**
 * Creates or updates the files. One you've changed stays as it is if the new version doesn't
 * change it too. If it does, nothing is updated: files from two versions may not work together.
 */
function copyFiles(tree, home, overwrite) {
  const names = readdirSync(SOURCE).filter((name) => !name.startsWith('.'));
  const releases = Object.values(released);
  const files = names.map((name) => {
    const path = posix.join(home, name);
    const text = readFileSync(join(SOURCE, name), 'utf8');
    const theirs = tree.exists(path) ? fingerprint(tree.read(path).toString()) : undefined;
    const file = { name, path, text, latest: fingerprint(text), theirs };
    const isKnown = file.theirs === file.latest || releases.some((release) => release[name] === file.theirs);
    return { ...file, isEdited: !!file.theirs && !isKnown };
  });

  // Which releases they could be on, going by the files they haven't changed.
  const latest = Object.fromEntries(files.map((file) => [file.name, file.latest]));
  const origins = [...releases, latest].filter((release) =>
    files.every((file) => file.isEdited || !file.theirs || file.theirs === release[file.name]),
  );
  const isNew = (file) => !origins.length || origins.some((release) => release[file.name] !== file.latest);
  const clashes = files.filter((file) => file.isEdited && isNew(file));
  if (clashes.length && !overwrite) {
    throw new SchematicsException(
      [
        `Kōdon ${version} changes ${clashes.length === 1 ? `a file you've changed too` : `files you've changed too`}:`,
        ...clashes.map((file) => `  ${file.path.slice(1)}`),
        'Nothing was updated, because half an update could break your toasts. To take the new version,',
        'commit your work, run ng add kodon --overwrite, and put your changes back from the git diff.',
      ].join('\n'),
    );
  }

  const created = files.filter((file) => !file.theirs);
  const updated = files.filter((file) => file.theirs && file.theirs !== file.latest && (!file.isEdited || overwrite));
  for (const file of created) tree.create(file.path, file.text);
  for (const file of updated) tree.overwrite(file.path, file.text);
  return { created, updated, kept: files.filter((file) => file.isEdited && !overwrite) };
}

/** Adds the packages the project doesn't have, and returns the task that installs them. */
function addPackages(tree, context, manifest, angular) {
  const needed = {
    // npm would pick the newest CDK, which refuses an older Angular.
    '@angular/cdk': `^${angular}.0.0`,
    '@angular/forms': manifest.dependencies?.['@angular/core'],
    '@floating-ui/dom': tested['@floating-ui/dom'],
    '@lucide/angular': tested['@lucide/angular'],
    'ng-primitives': tested['ng-primitives'],
  };
  const present = { ...manifest.peerDependencies, ...manifest.devDependencies, ...manifest.dependencies };
  const missing = Object.entries(needed).filter(([name]) => !present[name]);
  if (!missing.length) return;

  const all = [...Object.entries(manifest.dependencies ?? {}), ...missing];
  manifest.dependencies = Object.fromEntries(all.sort(([a], [b]) => a.localeCompare(b)));
  const text = tree.read('/package.json').toString();
  const indent = text.match(/^[ \t]+/m)?.[0] ?? '  ';
  tree.overwrite('/package.json', JSON.stringify(manifest, null, indent) + (text.endsWith('\n') ? '\n' : ''));
  return context.addTask(new NodePackageInstallTask());
}

/** Adds provideKodonToast() to the app. False if the CLI can't tell where it goes. */
async function addProvider(tree, context, project, home) {
  // The CLI finds the right file and we don't know which, so the import's path comes after.
  const placeholder = 'kodon/provide-toast';
  const trial = tree.branch();
  const rule = addRootProvider(project, ({ code, external }) => code`${external('provideKodonToast', placeholder)}()`);
  try {
    await new Promise((resolve, reject) => callRule(rule, trial, context).subscribe({ next: resolve, error: reject }));
  } catch {
    return false;
  }

  const change = trial.actions.find((action) => 'content' in action && action.content.includes(placeholder));
  if (!change) return false;
  const text = change.content.toString();
  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  tree.overwrite(
    change.path,
    text
      .replace(placeholder, importPath(change.path, posix.join(home, 'provide-toast')))
      // The CLI puts it at the end of the last provider's line. Give it a line of its own.
      .replace(/^([ \t]*)(?!.*\bproviders\b)(.*), provideKodonToast\(\)/m, `$1$2,${newline}$1provideKodonToast()`),
  );
  return true;
}

function importPath(from, to) {
  const path = posix.relative(posix.dirname(from), to);
  return path.startsWith('.') ? path : `./${path}`;
}

function report({ created, updated, kept }, home, { isFirst, isLibrary, isProvided }) {
  const folder = home.slice(1);
  const changed = created.length + updated.length;
  const lines = [''];

  if (isFirst) {
    lines.push(
      `Ding. Kōdon ${version} is in ${folder}, and the files are yours.`,
      '',
      `  toast = inject(KodonToast);   // from ${folder}/toast.service`,
      `  this.toast.success('Changes saved');`,
      '',
      'Everything it can do: https://kodon.kokkin.is',
    );
  } else if (changed) {
    lines.push(
      `Updated ${changed} ${changed === 1 ? 'file' : 'files'} in ${folder} to Kōdon ${version}.`,
      `What's new: https://github.com/Kokkinis99/Kodon/blob/main/CHANGELOG.md`,
    );
  } else {
    lines.push(`Kōdon ${version} is already in ${folder}, and up to date.`);
  }
  if (kept.length) lines.push(`Your changes to ${kept.map((file) => file.name).join(', ')} are still there.`);

  if (!isProvided) {
    lines.push(
      '',
      isLibrary
        ? `One thing left: add provideKodonToast() to the providers of the app that uses it.`
        : `One thing left: it wasn't clear where this app lists its providers, so add provideKodonToast() there yourself.`,
      `It's in ${folder}/provide-toast.`,
    );
  }
  return lines.join('\n');
}

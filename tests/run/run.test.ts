import fs from 'node:fs';
import path from 'node:path';

import { add } from 'sv';
import { describe, expect, inject, test } from 'vitest';

import addon from '../../src/index.js';
import { demoLoad } from '../../src/generate.js';
import { edit, fromTemplate, read, tree, write } from '../setup/project.js';

/** Every option, as the command line hands them on once it has asked for the missing ones. */
const DEFAULTS = { locales: 'en', format: 'curly', routing: 'cookie', typegen: true, extensions: [], demo: true };

/** A fresh kit-ts project named `name`, changed by `prepare`. */
const project = (name: string, prepare: (cwd: string) => void = () => {}): string => {
  const cwd = fromTemplate(path.join(inject('testDir'), 'run', name), 'kit-ts');
  prepare(cwd);
  return cwd;
};

const depend = (name: string, version: string) => (cwd: string): void => edit(cwd, 'package.json', (content) => {
  const data = JSON.parse(content) as { dependencies?: Record<string, string> };
  return JSON.stringify({ ...data, dependencies: { ...data.dependencies, [name]: version } }, null, '\t');
});

/** Adds `options` to those of `sveltekit()` in the project's Vite config. */
const kitOptions = (options: string) => (cwd: string): void => edit(cwd, 'vite.config.ts', (content) => content.replace('adapter: adapter()', `adapter: adapter(),\n\t\t\t${options}`));

/** Sets the `imports` of the project's `package.json`, or removes them. */
const imports = (map: Record<string, unknown> | undefined) => (cwd: string): void => edit(cwd, 'package.json', (content) => {
  const data = JSON.parse(content) as { imports?: unknown };
  if (map) data.imports = map;
  else delete data.imports;
  return JSON.stringify(data, null, 2);
});

const run = async (cwd: string, options: Record<string, unknown>) => {
  const { status } = await add({ cwd, addons: { [addon.id]: addon }, options: { [addon.id]: options } });
  return status[addon.id];
};

/** What the CLI prints after a run, read as `sv` reads it: from the options alone. */
const nextSteps = (options: Record<string, unknown>): string[] => addon.nextSteps?.({
  options: { ...DEFAULTS, ...options },
  language: 'ts',
  directory: { src: 'src', lib: 'src/lib', kitRoutes: 'src/routes' },
} as unknown as Parameters<NonNullable<typeof addon.nextSteps>>[0]) ?? [];

/** Runs the add-on and returns why it canceled, failing if it wrote anything. */
const cancels = async (cwd: string, options: Record<string, unknown> = {}): Promise<string[]> => {
  const before = tree(cwd);
  const status = await run(cwd, options);
  expect(tree(cwd)).toEqual(before);
  expect(status).toBeInstanceOf(Array);
  return status as string[];
};

describe('cancels before any write', () => {
  test('a project set up already', async () => {
    const [current] = await cancels(project('installed', depend('sveltekit-i18n', '^3.4.1')));
    expect(current).toContain('depends on `sveltekit-i18n` already');
    expect(current).not.toContain('v2');

    const [old] = await cancels(project('installed-v2', depend('sveltekit-i18n', '^2.4.2')));
    expect(old).toContain('TROUBLESHOOTING.md#upgrading-from-v2');

    const [base] = await cancels(project('installed-base', depend('@sveltekit-i18n/base', '^3.3.2')));
    expect(base).toContain('`@sveltekit-i18n/base`');
  });

  test('an option the command line passed unread', async () => {
    const [reason] = await cancels(project('option'), { locales: 'en,en_US' });
    expect(reason).toBe('Not a locale: en_US.');
  });

  test('routing: prefix under a base the add-on cannot read', async () => {
    const cwd = project('base', (dir) => edit(dir, 'vite.config.ts', (content) => content.replace('adapter: adapter()', 'adapter: adapter(),\n\t\t\tpaths: { base: process.env.BASE_PATH }')));
    expect(read(cwd, 'vite.config.ts')).toContain('process.env.BASE_PATH');
    const [reason] = await cancels(cwd, { routing: 'prefix' });
    expect(reason).toContain('`kit.paths.base` as a string literal');
    const [translated] = await cancels(cwd, { routing: 'translated' });
    expect(translated).toContain('`routing: translated` needs `kit.paths.base` as a string literal');
  });

  test('an i18n module of another setup', async () => {
    const [reason] = await cancels(project('i18n', (dir) => edit(dir, 'src/lib/i18n.ts', () => 'export const t = (key: string) => key;\n')));
    expect(reason).toContain('src/lib/i18n.ts');
  });

  test('routing: translated beside an i18n module short of what the generated files import', async () => {
    const i18n = "import { defineI18n } from 'sveltekit-i18n/kit';\n\nexport const { handle, load, use, get } = defineI18n({});\n";
    const [reason] = await cancels(project('i18n-short', (dir) => edit(dir, 'src/lib/i18n.ts', () => i18n)), { routing: 'translated' });
    expect(reason).toContain('`reroute`, `delocalize`, `localizePath`, `localizeHref`');
    // The docs of the package the project imports `defineI18n` from.
    expect(reason).toContain('https://github.com/sveltekit-i18n/lib/blob/master/docs/README.md#translated-pathnames');
    const icu = project('i18n-short-icu', (dir) => edit(dir, 'src/lib/i18n.ts', () => i18n.replace('sveltekit-i18n/kit', '@sveltekit-i18n/base/kit')));
    const [icuReason] = await cancels(icu, { routing: 'translated', format: 'icu' });
    expect(icuReason).toContain('https://github.com/sveltekit-i18n/base/blob/master/docs/README.md#translated-pathnames');

    const based = project('i18n-short-base', (dir) => {
      edit(dir, 'src/lib/i18n.ts', () => i18n.replace('get }', 'get, reroute, delocalize, localizePath, localizeHref }'));
      edit(dir, 'vite.config.ts', (content) => content.replace('adapter: adapter()', "adapter: adapter(),\n\t\t\tpaths: { base: '/app' }"));
    });
    const [config] = await cancels(based, { routing: 'translated' });
    expect(config).toContain('does not export `config`');

    const [broken] = await cancels(project('i18n-unparsed', (dir) => edit(dir, 'src/lib/i18n.ts', () => 'export const = defineI18n;\n')), { routing: 'translated' });
    expect(broken).toContain('does not parse');
  });

  test('routing: prefix beside an i18n module without the `localizeHref` the demo links with', async () => {
    const i18n = "import { defineI18n } from 'sveltekit-i18n/kit';\n\nexport const { handle, load, use, get } = defineI18n({});\n";
    const [reason] = await cancels(project('i18n-short-prefix', (dir) => edit(dir, 'src/lib/i18n.ts', () => i18n)), { routing: 'prefix' });
    expect(reason).toContain('does not export `localizeHref`');
    expect(reason).toContain('`routing: prefix`');
    // Without the demo, nothing imports it.
    const plain = project('i18n-prefix-plain', (dir) => edit(dir, 'src/lib/i18n.ts', () => i18n));
    expect(await run(plain, { ...DEFAULTS, routing: 'prefix', demo: false })).not.toBeInstanceOf(Array);
  });

  test('routing: prefix beside a locale module of another setup', async () => {
    const cwd = project('locale', (dir) => edit(dir, 'src/lib/locale.ts', () => "export const locale = 'en';\n"));
    const [reason] = await cancels(cwd, { routing: 'prefix' });
    expect(reason).toContain('src/lib/locale.ts');
  });

  test('routing: prefix beside a locale module short of what the generated files import', async () => {
    const cwd = project('locale-short', (dir) => edit(dir, 'src/lib/locale.ts', () => 'export const localeOf = (pathname: string) => pathname;\n'));
    const [reason] = await cancels(cwd, { routing: 'prefix' });
    expect(reason).toContain('src/lib/locale.ts');
    expect(reason).toContain('`isPrefixed`');
    expect(reason).toContain('`pathOf`');

    const unparsed = project('locale-unparsed', (dir) => edit(dir, 'src/lib/locale.ts', () => 'export const = ;\n'));
    const [broken] = await cancels(unparsed, { routing: 'prefix' });
    expect(broken).toContain('does not parse');

    const namespaced = project('locale-namespace', (dir) => edit(dir, 'src/lib/locale.ts', () => "export * as helpers from './helpers';\n"));
    const [why] = await cancels(namespaced, { routing: 'prefix' });
    expect(why).toContain('`localeOf`');
  });

  test('routing: prefix keeps a locale module that has what the generated files import', async () => {
    // Without the demo, nothing imports the helpers it links with.
    const helpers = project('locale-helpers', (dir) => edit(dir, 'src/lib/locale.ts', () => 'export const localeOf = (pathname: string) => pathname;\nexport const isPrefixed = (segment: string) => !!segment;\n'));
    expect(await run(helpers, { ...DEFAULTS, routing: 'prefix', demo: false })).not.toBeInstanceOf(Array);
    expect(read(helpers, 'src/lib/locale.ts')).not.toContain('pathOf');

    // An `export *` may export anything, and is taken at its word.
    const starred = project('locale-star', (dir) => edit(dir, 'src/lib/locale.ts', () => "export * from './helpers';\n"));
    expect(await run(starred, { ...DEFAULTS, routing: 'prefix', demo: false })).not.toBeInstanceOf(Array);
    expect(read(starred, 'src/lib/locale.ts')).toBe("export * from './helpers';\n");
  });
  test('a routes directory the add-on cannot read', async () => {
    const cwd = project('routes-unknown', kitOptions('files: { routes: process.env.ROUTES }'));
    const [reason] = await cancels(cwd);
    expect(reason).toContain('`files.routes`');
    expect(reason).not.toContain('object literal in the one');
  });

  test('a `#lib` the add-on cannot map to a directory', async () => {
    const conditional = project('lib-conditional', (dir) => edit(dir, 'package.json', (content) => {
      const data = JSON.parse(content) as { imports: Record<string, unknown> };
      data.imports['#lib/*'] = { browser: './src/lib/browser/*', default: './src/lib/*' };
      return JSON.stringify(data, null, 2);
    }));
    const [reason] = await cancels(conditional);
    expect(reason).toContain('which directory `#lib` maps to');
    expect(fs.existsSync(path.join(conditional, 'src/lib/i18n.ts'))).toBe(false);
  });

  test('Kit options the add-on cannot read', async () => {
    const config = "import adapter from '@sveltejs/adapter-auto';\nimport { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\n\nconst options = { adapter: adapter() };\n\nexport default defineConfig({ plugins: [sveltekit(options)] });\n";
    const cwd = project('options-unknown', (dir) => edit(dir, 'vite.config.ts', () => config));
    const [reason] = await cancels(cwd);
    expect(reason).toContain('one object literal passed to a single `sveltekit()` call');
    expect(read(cwd, 'vite.config.ts')).toBe(config);
  });
});

describe('leaves a file alone, and says so', () => {
  test('a hooks file that does not parse, and a handle it does not merge into', async () => {
    const broken = 'export const handle = ;\n';
    const cwd = project('unparsed', (dir) => {
      edit(dir, 'src/hooks.server.ts', () => broken);
      edit(dir, 'src/routes/+layout.server.ts', () => 'const load = async () => ({});\nexport { load };\n');
    });
    expect(await run(cwd, DEFAULTS)).toBe('success');

    expect(read(cwd, 'src/hooks.server.ts')).toBe(broken);
    expect(read(cwd, 'src/routes/+layout.server.ts')).toBe('const load = async () => ({});\nexport { load };\n');
    // The rest is written.
    expect(read(cwd, 'src/lib/i18n.ts')).toContain('defineI18n');
    expect(read(cwd, 'src/routes/+layout.ts')).toContain('i18nLoad');

    const steps = nextSteps(DEFAULTS).join('\n');
    expect(steps).toContain('src/hooks.server.ts');
    expect(steps).toContain('it does not parse.');
    expect(steps).toContain('src/routes/+layout.server.ts');
  });

  test('another i18n library, and a base the add-on cannot read', async () => {
    const cwd = project('notes', (dir) => {
      depend('svelte-i18n', '^4.0.0')(dir);
      edit(dir, 'vite.config.ts', (content) => content.replace('adapter: adapter()', 'adapter: adapter(),\n\t\t\tpaths: { base: process.env.BASE_PATH }'));
    });
    expect(await run(cwd, DEFAULTS)).toBe('success');
    expect(read(cwd, 'src/lib/i18n.ts')).not.toContain('basePath');

    const steps = nextSteps(DEFAULTS).join('\n');
    expect(steps).toContain('svelte-i18n');
    expect(steps).toContain('kit.paths.base');
  });

  test('custom routing names the locale stub it wrote, and says what to add when it wrote none', async () => {
    const custom = { ...DEFAULTS, routing: 'custom' };
    const stubbed = project('custom-stub', (dir) => edit(dir, 'src/hooks.server.ts', () => 'export const handleLocale = 1;\n'));
    expect(await run(stubbed, custom)).toBe('success');
    expect(read(stubbed, 'src/hooks.server.ts')).toContain('const handleLocale2');
    expect(nextSteps(custom).join('\n')).toContain('`handleLocale2` stub');

    const skipped = project('custom-skipped', (dir) => edit(dir, 'src/hooks.server.ts', () => 'const handle = async ({ event, resolve }) => resolve(event);\nexport { handle };\n'));
    expect(await run(skipped, custom)).toBe('success');
    const steps = nextSteps(custom).join('\n');
    expect(steps).not.toContain('stub');
    expect(steps).toContain('fills `event.locals.lang`');
  });

  test('merges into the hooks and params Kit reads: a directory\'s index first, then JavaScript', async () => {
    const hooks = 'export const handle = async ({ event, resolve }) => resolve(event);\n';
    const params = "import { defineParams } from '@sveltejs/kit/params';\n\nexport const params = defineParams({});\n";
    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };
    const index = project('kit-index', (dir) => {
      for (const file of ['src/hooks.server/index.ts', 'src/hooks.server.ts']) edit(dir, file, () => hooks);
      for (const file of ['src/params/index.ts', 'src/params.ts']) edit(dir, file, () => params);
    });
    expect(await run(index, prefix)).toBe('success');
    expect(read(index, 'src/hooks.server/index.ts')).toContain('sequence(handle, i18nHandle)');
    expect(read(index, 'src/params/index.ts')).toContain('locale: (param) =>');
    expect(read(index, 'src/hooks.server.ts')).toBe(hooks);
    expect(read(index, 'src/params.ts')).toBe(params);
    expect(nextSteps(prefix).join('\n')).toContain('imports src/params/index.ts and src/lib/locale.ts with the runtime itself');
    expect(nextSteps(prefix).join('\n')).not.toContain('is your own');

    const js = project('kit-js', (dir) => {
      for (const file of ['src/hooks.server.js', 'src/hooks.server.ts']) edit(dir, file, () => hooks);
      for (const file of ['src/params.js', 'src/params.ts']) edit(dir, file, () => params);
    });
    expect(await run(js, prefix)).toBe('success');
    expect(read(js, 'src/hooks.server.js')).toContain('sequence(handle, i18nHandle)');
    expect(read(js, 'src/params.js')).toContain('locale: (param) =>');
    expect(read(js, 'src/hooks.server.ts')).toBe(hooks);
    expect(read(js, 'src/params.ts')).toBe(params);
    // A JavaScript `params` still imports the TypeScript locale helpers.
    expect(nextSteps(prefix).join('\n')).toContain('imports src/lib/locale.ts with the runtime itself');

    // With JavaScript locale helpers too, Node strips nothing.
    const plain = project('kit-plain-js', (dir) => {
      edit(dir, 'src/params.js', () => params);
      edit(dir, 'src/lib/locale.js', () => 'export const localeOf = () => {};\nexport const isPrefixed = () => {};\nexport const LOCALES = [];\nexport const pathOf = () => {};\nexport const routeOf = () => {};\n');
    });
    expect(await run(plain, prefix)).toBe('success');
    expect(read(plain, 'src/params.js')).toContain("from '#lib/locale.js'");
    expect(nextSteps(prefix).join('\n')).not.toContain('strips types');
    // Helpers of the project's own are told what the generated ones do.
    expect(nextSteps(prefix).join('\n')).toContain('src/lib/locale.js is your own: its `localeOf` must read the first segment decoded, as the `locale` matcher receives it, and its `routeOf` must drop that segment however it is spelled (`/c%73` too) and keep one leading slash');
  });

  test('writes the hooks, params and template where Kit\'s `files` puts them', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const moved = project('files-moved', (dir) => {
      kitOptions("files: { hooks: { server: 'src/server-hooks', universal: './src/universal.js' }, appTemplate: 'src/shell.html' }")(dir);
      fs.copyFileSync(path.join(dir, 'src/app.html'), path.join(dir, 'src/shell.html'));
    });
    const template = read(moved, 'src/app.html');
    expect(await run(moved, translated)).toBe('success');
    expect(read(moved, 'src/server-hooks.ts')).toContain('sequence(localize, i18nHandle)');
    // A path with an extension is the file itself, whatever the project's language.
    expect(read(moved, 'src/universal.js')).toContain("export { reroute } from '#lib/i18n.js';");
    expect(read(moved, 'src/shell.html')).toMatch(/<html[^>]* lang="%lang%" dir="%dir%"/);
    expect(read(moved, 'src/app.html')).toBe(template);
    for (const file of ['src/hooks.server.ts', 'src/hooks.ts', 'src/universal.js.ts']) expect(fs.existsSync(path.join(moved, file)), file).toBe(false);

    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };
    const params = project('files-params', kitOptions("files: { params: 'src/matchers' }"));
    expect(await run(params, prefix)).toBe('success');
    expect(read(params, 'src/matchers.ts')).toContain('locale: (param) =>');
    expect(fs.existsSync(path.join(params, 'src/params.ts'))).toBe(false);
    expect(nextSteps(prefix).join('\n')).toContain('imports src/matchers.ts and src/lib/locale.ts with the runtime itself');

    // `files.src` moves every default, and a directory's index under it is read as Kit reads it.
    const source = project('files-src', (dir) => {
      kitOptions("files: { src: 'source', routes: 'src/routes', appTemplate: 'src/app.html' }")(dir);
      write(dir, 'source/hooks.server/index.ts', 'export const handle = async ({ event, resolve }) => resolve(event);\n');
    });
    expect(await run(source, translated)).toBe('success');
    expect(read(source, 'source/hooks.server/index.ts')).toContain('sequence(handle, localize, i18nHandle)');
    expect(read(source, 'source/hooks.ts')).toContain('export { reroute }');
    for (const file of ['src/hooks.ts', 'src/hooks.server.ts', 'source/hooks.server.ts']) expect(fs.existsSync(path.join(source, file)), file).toBe(false);

    // A module extension of the app's own.
    const mts = project('files-extensions', (dir) => {
      kitOptions("moduleExtensions: ['.js', '.ts', '.mts']")(dir);
      write(dir, 'src/hooks.server.mts', 'export const handle = async ({ event, resolve }) => resolve(event);\n');
    });
    expect(await run(mts, DEFAULTS)).toBe('success');
    expect(read(mts, 'src/hooks.server.mts')).toContain('sequence(handle, i18nHandle)');
    expect(fs.existsSync(path.join(mts, 'src/hooks.server.ts'))).toBe(false);
  });

  test('wires the routes where `files.routes`, or `files.src` it defaults under, puts them', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const routes = project('files-routes', (dir) => {
      kitOptions("files: { routes: 'app/routes' }")(dir);
      fs.mkdirSync(path.join(dir, 'app'));
      fs.renameSync(path.join(dir, 'src/routes'), path.join(dir, 'app/routes'));
      write(dir, 'app/routes/[[lang]]/+page.svelte', '<p>taken</p>\n');
    });
    expect(await run(routes, translated)).toBe('success');
    for (const file of ['+layout.server.ts', '+layout.ts', 'demo/sveltekit-i18n/+page.svelte']) expect(fs.existsSync(path.join(routes, 'app/routes', file)), file).toBe(true);
    expect(read(routes, 'app/routes/+layout.svelte')).toContain('use(() => data)');
    expect(read(routes, 'app/routes/demo/DemoLinks.svelte')).toContain('sveltekit-i18n');
    expect(fs.existsSync(path.join(routes, 'src/routes'))).toBe(false);
    expect(nextSteps(translated).join('\n')).toContain('app/routes/[[lang]]');

    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };
    const source = project('files-src-routes', (dir) => {
      kitOptions("files: { src: 'source' }")(dir);
      fs.mkdirSync(path.join(dir, 'source'));
      fs.renameSync(path.join(dir, 'src/routes'), path.join(dir, 'source/routes'));
      fs.renameSync(path.join(dir, 'src/app.html'), path.join(dir, 'source/app.html'));
    });
    expect(await run(source, prefix)).toBe('success');
    for (const file of ['+layout.server.ts', '+layout.ts', '[[lang=locale]]/demo/sveltekit-i18n/+page.svelte', '[[lang=locale]]/demo/sveltekit-i18n/+page.ts']) {
      expect(fs.existsSync(path.join(source, 'source/routes', file)), file).toBe(true);
    }
    expect(read(source, 'source/routes/+layout.svelte')).toContain('use(() => data)');
    expect(read(source, 'source/params.ts')).toContain('locale: (param) =>');
    expect(read(source, 'source/app.html')).toMatch(/<html[^>]* lang="%lang%"/);
    expect(fs.existsSync(path.join(source, 'src/routes'))).toBe(false);
    expect(nextSteps(prefix).join('\n')).toContain('source/routes/[[lang=locale]]/');
  });

  test('writes `app.d.ts` and typegen\'s artifact under `files.src`', async () => {
    const moved = (dir: string): void => {
      kitOptions("files: { src: 'source' }")(dir);
      fs.renameSync(path.join(dir, 'src'), path.join(dir, 'source'));
      imports({ '#lib/*': './source/lib/*' })(dir);
    };
    const cwd = project('files-src-typegen', moved);
    expect(await run(cwd, { ...DEFAULTS, routing: 'custom', typegen: true })).toBe('success');
    expect(read(cwd, 'source/app.d.ts')).toMatch(/lang\?: string/);
    expect(read(cwd, 'vite.config.ts')).toContain("outFile: 'source/i18n-schema.d.ts'");
    expect(read(cwd, '.gitignore')).toContain('source/i18n-schema.d.ts');
    expect(read(cwd, '.gitignore')).not.toMatch(/^src\/i18n-schema\.d\.ts$/m);
    expect(fs.existsSync(path.join(cwd, 'src'))).toBe(false);

    const root = project('files-src-root', (dir) => {
      kitOptions("files: { src: '.' }")(dir);
      for (const entry of fs.readdirSync(path.join(dir, 'src'))) fs.renameSync(path.join(dir, 'src', entry), path.join(dir, entry));
      fs.rmdirSync(path.join(dir, 'src'));
      imports({ '#lib/*': './lib/*' })(dir);
    });
    expect(await run(root, { ...DEFAULTS, routing: 'custom', typegen: true })).toBe('success');
    expect(read(root, 'app.d.ts')).toMatch(/lang\?: string/);
    expect(read(root, 'vite.config.ts')).toContain("outFile: 'i18n-schema.d.ts'");
    expect(read(root, '.gitignore')).toMatch(/^i18n-schema\.d\.ts$/m);
    expect(fs.existsSync(path.join(root, 'src'))).toBe(false);

    const plain = project('src-typegen');
    expect(await run(plain, { ...DEFAULTS, routing: 'custom', typegen: true })).toBe('success');
    expect(read(plain, 'vite.config.ts')).not.toContain('outFile');
    expect(read(plain, '.gitignore')).toContain('src/i18n-schema.d.ts');
  });

  test('adds the `check:i18n` script with typegen, beside the scripts the project has', async () => {
    const scripts = (cwd: string) => (JSON.parse(read(cwd, 'package.json')) as { scripts?: Record<string, string> }).scripts;
    const set = (value: Record<string, string> | undefined) => (dir: string): void => edit(dir, 'package.json', (content) => (
      JSON.stringify({ ...JSON.parse(content) as object, scripts: value }, null, 2)
    ));
    const command = 'sveltekit-i18n-typegen generate --strict';

    const cwd = project('script');
    const before = scripts(cwd);
    expect(await run(cwd, DEFAULTS)).toBe('success');
    expect(scripts(cwd)).toEqual({ ...before, 'check:i18n': command });
    expect(nextSteps(DEFAULTS).join('\n')).not.toContain('check:i18n');

    const without = project('script-no-typegen');
    expect(await run(without, { ...DEFAULTS, typegen: false })).toBe('success');
    expect(scripts(without)).toEqual(before);

    const bare = project('script-none', set(undefined));
    expect(await run(bare, DEFAULTS)).toBe('success');
    expect(scripts(bare)).toEqual({ 'check:i18n': command });

    // One of the project's own is kept, an empty one too, and what it would have run is named.
    for (const own of ['node check.js', '']) {
      const kept = project('script-own', set({ 'check:i18n': own }));
      expect(await run(kept, DEFAULTS)).toBe('success');
      expect(scripts(kept)).toEqual({ 'check:i18n': own });
      expect(nextSteps(DEFAULTS).join('\n')).toContain(`run \`npx ${command}\``);
    }
  });

  test('writes the lib modules where `#lib` maps, else under `files.src`', async () => {
    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };

    // The project's own `#lib/*`, under a moved `files.src`.
    const source = project('lib-imports', (dir) => {
      kitOptions("files: { src: 'source' }")(dir);
      fs.renameSync(path.join(dir, 'src'), path.join(dir, 'source'));
      imports({ '#lib/*': './source/lib/*' })(dir);
    });
    expect(await run(source, prefix)).toBe('success');
    for (const file of ['i18n.ts', 'locale.ts', 'translations/en/common.json', 'translations/cs/common.json']) {
      expect(fs.existsSync(path.join(source, 'source/lib', file)), file).toBe(true);
    }
    expect(fs.existsSync(path.join(source, 'src'))).toBe(false);
    expect((JSON.parse(read(source, 'package.json')) as { imports: unknown }).imports).toEqual({ '#lib/*': './source/lib/*', '#lib': './source/lib/index.js' });
    expect(nextSteps(prefix).join('\n')).toContain('source/lib/translations/<locale>/');

    // `#lib/*` wins over `files.src`: it is what the generated imports resolve through.
    const shared = project('lib-elsewhere', imports({ '#lib/*': './shared/*' }));
    expect(await run(shared, DEFAULTS)).toBe('success');
    expect(read(shared, 'shared/i18n.ts')).toContain('defineI18n');
    expect(fs.existsSync(path.join(shared, 'src/lib/i18n.ts'))).toBe(false);

    // No `#lib` yet: the add-on maps it under `files.src`.
    const fresh = project('lib-unmapped', (dir) => {
      kitOptions("files: { src: 'app' }")(dir);
      fs.renameSync(path.join(dir, 'src'), path.join(dir, 'app'));
      imports(undefined)(dir);
    });
    expect(await run(fresh, DEFAULTS)).toBe('success');
    expect(read(fresh, 'app/lib/i18n.ts')).toContain('defineI18n');
    expect((JSON.parse(read(fresh, 'package.json')) as { imports: unknown }).imports).toEqual({ '#lib': './app/lib/index.js', '#lib/*': './app/lib/*' });
  });

  test('a `files` path the add-on cannot read', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const cwd = project('files-unknown', kitOptions('files: { hooks: { server: process.env.SERVER, universal: `${process.env.DIR}/hooks` }, appTemplate: process.env.TEMPLATE }'));
    const template = read(cwd, 'src/app.html');
    expect(await run(cwd, translated)).toBe('success');
    for (const file of ['src/hooks.server.ts', 'src/hooks.ts']) expect(fs.existsSync(path.join(cwd, file)), file).toBe(false);
    expect(read(cwd, 'src/app.html')).toBe(template);
    // The rest is written.
    expect(read(cwd, 'src/routes/+layout.ts')).toContain('i18nLoad');
    const steps = nextSteps(translated).join('\n');
    expect(steps).toContain('`files.hooks.server`');
    expect(steps).toContain('`files.hooks.universal`');
    expect(steps).toContain('`files.appTemplate`');
    expect(steps).toContain('export { reroute } from \'#lib/i18n.js\'');

    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };
    const params = project('files-unknown-params', kitOptions('files: { params: process.env.PARAMS }'));
    expect(await run(params, prefix)).toBe('success');
    expect(fs.existsSync(path.join(params, 'src/params.ts'))).toBe(false);
    expect(read(params, 'src/hooks.server.ts')).toContain('#lib/i18n.js');
    expect(nextSteps(prefix).join('\n')).toContain('`files.params`');

    const extensions = project('files-unknown-extensions', kitOptions('moduleExtensions: process.env.EXTENSIONS'));
    expect(await run(extensions, DEFAULTS)).toBe('success');
    expect(fs.existsSync(path.join(extensions, 'src/hooks.server.ts'))).toBe(false);
    expect(read(extensions, 'src/app.html')).toContain('lang="%lang%"');
    expect(nextSteps(DEFAULTS).join('\n')).toContain('cannot read `moduleExtensions` of Kit\'s options');
    // `app.d.ts` and typegen's artifact go under `files.src`.
    const custom = { ...DEFAULTS, routing: 'custom', typegen: true };
    const source = project('files-unknown-src', (dir) => {
      kitOptions("files: { src: process.env.SRC, routes: 'src/routes', hooks: { server: 'src/hooks.server' }, appTemplate: 'src/app.html' }")(dir);
      imports({ '#lib/*': './src/lib/*' })(dir);
    });
    const types = read(source, 'src/app.d.ts');
    expect(await run(source, custom)).toBe('success');
    expect(read(source, 'src/app.d.ts')).toBe(types);
    expect(read(source, 'vite.config.ts')).not.toContain('typegen(');
    expect(read(source, '.gitignore')).not.toContain('i18n-schema.d.ts');
    expect(read(source, 'src/hooks.server.ts')).toContain('#lib/i18n.js');
    const notes = nextSteps(custom).join('\n');
    expect(notes).toContain('`lang?: string` to `App.Locals`');
    expect(notes).toContain("outFile: '<files.src>/i18n-schema.d.ts'");
  });

  test('translated routing re-exports reroute from the module Kit reads, and leaves one of the app\'s own alone', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const index = project('universal-index', (dir) => edit(dir, 'src/hooks/index.ts', () => 'export const transport = {};\n'));
    expect(await run(index, translated)).toBe('success');
    expect(read(index, 'src/hooks/index.ts')).toContain("export { reroute } from '#lib/i18n.js';");
    expect(fs.existsSync(path.join(index, 'src/hooks.ts'))).toBe(false);

    const javascript = project('universal-js', (dir) => edit(dir, 'src/hooks.js', () => 'export const transport = {};\n'));
    expect(await run(javascript, translated)).toBe('success');
    expect(read(javascript, 'src/hooks.js')).toContain("export { reroute } from '#lib/i18n.js';");
    expect(fs.existsSync(path.join(javascript, 'src/hooks.ts'))).toBe(false);

    const own = 'export const reroute = () => undefined;\n';
    const rerouted = project('universal-own', (dir) => edit(dir, 'src/hooks.ts', () => own));
    expect(await run(rerouted, translated)).toBe('success');
    expect(read(rerouted, 'src/hooks.ts')).toBe(own);
    expect(nextSteps(translated).join('\n')).toContain('a `reroute` of its own');
  });

  test('translated routing names the routes its catch-all takes from the app', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const cwd = project('translated-taken', (dir) => {
      edit(dir, 'src/routes/cs/+page.svelte', () => '<h1>cs</h1>\n');
      edit(dir, 'src/routes/CS/+page.svelte', () => '<h1>CS</h1>\n');
      edit(dir, 'src/routes/(app)/[[lang]]/+page.svelte', () => '<h1>lang</h1>\n');
      edit(dir, 'src/routes/[lang=locale]/about/+page.svelte', () => '<h1>about</h1>\n');
      edit(dir, 'src/routes/(docs)/[lang=supported-locale]/guide/+page.svelte', () => '<h1>guide</h1>\n');
      edit(dir, 'src/routes/(shop)/[current-lang=locale]/cart/+page.svelte', () => '<h1>cart</h1>\n');
      edit(dir, 'src/routes/[lang-code]/+page.svelte', () => '<h1>code</h1>\n');
      edit(dir, 'src/routes/en/+page.svelte', () => '<h1>en</h1>\n');
      edit(dir, 'src/routes/[slug]/+page.svelte', () => '<h1>slug</h1>\n');
      edit(dir, 'src/routes/[...rest]/+page.svelte', () => '<h1>404</h1>\n');
    });
    expect(await run(cwd, translated)).toBe('success');
    const steps = nextSteps(translated).join('\n');
    expect(steps).toContain('src/routes/cs');
    expect(steps).toContain('src/routes/(app)/[[lang]]');
    expect(steps).toContain('src/routes/[lang=locale]');
    expect(steps).toContain('src/routes/(docs)/[lang=supported-locale]');
    expect(steps).toContain('src/routes/(shop)/[current-lang=locale]');
    expect(steps).not.toContain('src/routes/[lang-code]');
    // The catch-all's prefix matches as it is spelled, so `/CS` stays the default locale's.
    expect(steps).not.toContain('src/routes/CS');
    expect(steps).not.toContain('src/routes/en');
    expect(steps).not.toContain('src/routes/[slug]');
    expect(steps).not.toContain('src/routes/[...rest]');
  });

  test('translated routing asks for the redirect where it left hooks.server alone, and lists a prerendered pathname with a second locale only', async () => {
    const translated = { ...DEFAULTS, locales: 'en,cs', routing: 'translated' };
    const cwd = project('translated-skipped', (dir) => edit(dir, 'src/hooks.server.ts', () => 'const handle = async ({ event, resolve }) => resolve(event);\nexport { handle };\n'));
    expect(await run(cwd, translated)).toBe('success');
    const steps = nextSteps(translated).join('\n');
    expect(steps).toContain('Run the redirect of *One page, one pathname per locale* before it');
    expect(steps).toContain('`/cs` for a prerendered home page');

    const single = { ...translated, locales: 'en' };
    expect(await run(project('translated-single'), single)).toBe('success');
    const once = nextSteps(single).join('\n');
    expect(once).not.toContain('prerender.entries');
    expect(once).not.toContain('Run the redirect');
  });

  test('prefix routing links through localizeHref(), and needs a Node that strips types on Node only', async () => {
    const prefix = { ...DEFAULTS, routing: 'prefix' };
    const cwd = project('prefix-steps');
    expect(await run(cwd, prefix)).toBe('success');
    const steps = nextSteps(prefix).join('\n');
    expect(steps).toContain('localizeHref(pathOf(path, locale), locale)');
    expect(steps).not.toContain('resolve(pathOf(');
    expect(read(cwd, 'src/lib/i18n.ts')).toContain('export const { handle, load, use, get, localizeHref } = defineI18n(');
    expect(steps).toContain('On Node, build on 22.18 or newer (23.6 on Node 23): Kit\'s build imports src/params.ts and src/lib/locale.ts with');
  });

  test('a Vite config under a name sv does not edit', async () => {
    const cwd = project('vite-mjs', (dir) => {
      fs.renameSync(path.join(dir, 'vite.config.ts'), path.join(dir, 'vite.config.mjs'));
    });
    const before = read(cwd, 'vite.config.mjs');
    expect(await run(cwd, DEFAULTS)).toBe('success');
    expect(read(cwd, 'vite.config.mjs')).toBe(before);
    expect(nextSteps(DEFAULTS).join('\n')).toContain('typegen({ config: \'src/lib/i18n.ts\'');
  });
});

describe('writes', () => {
  test('a prefixed demo whose load gives it its home link, whichever route serves the home page', async () => {
    const prefix = { ...DEFAULTS, locales: 'en,cs', routing: 'prefix' };
    const dir = 'src/routes/[[lang=locale]]/demo/sveltekit-i18n';
    const cwd = project('home-load');
    expect(await run(cwd, prefix)).toBe('success');
    expect(read(cwd, `${dir}/+page.svelte`)).toContain('href={resolve(data.home as Path)}');
    expect(read(cwd, `${dir}/+page.ts`)).toBe(demoLoad('ts'));
    expect(read(cwd, 'src/routes/demo/DemoLinks.svelte')).toContain("href={resolve('')}");

    // A load of the project's own gives no home link, so the page is not written beside it.
    for (const name of ['+page.js', '+page.server.ts']) {
      const own = project(`home-own-${name}`, (root) => write(root, `${dir}/${name}`, 'export const load = () => ({});\n'));
      expect(await run(own, prefix)).toBe('success');
      expect(fs.existsSync(path.join(own, `${dir}/+page.svelte`)), name).toBe(false);
      expect(fs.existsSync(path.join(own, `${dir}/+page.ts`)), name).toBe(false);
      expect(read(own, `${dir}/${name}`)).toBe('export const load = () => ({});\n');
      expect(nextSteps(prefix).join('\n')).toContain(`the route has a \`${name}\` of its own`);
    }
  });

  test('the demo messages in English, marking those of every other language for translating', async () => {
    const cwd = project('messages');
    expect(await run(cwd, { ...DEFAULTS, locales: 'cs,en-GB' })).not.toBeInstanceOf(Array);
    const greeting = (locale: string): string => (JSON.parse(read(cwd, `src/lib/translations/${locale}/common.json`)) as { greeting: string }).greeting;
    expect(greeting('cs')).toMatch(/^\[cs\] /);
    expect(greeting('en-GB')).toMatch(/^Hello/);
  });
});

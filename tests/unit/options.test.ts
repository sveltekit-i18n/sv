import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, test } from 'vitest';

import { readKitConfig } from '../../src/config.js';
import addon from '../../src/index.js';
import { parseLocales } from '../../src/locales.js';
import { readOptions } from '../../src/options.js';
import { TEST_DIR } from '../setup/global.js';

const defaults = { locales: 'en', format: 'curly', routing: 'cookie', typegen: true, extensions: [], demo: true };

describe('options', () => {
  test('locales are spelled as the core keys them', () => {
    expect(parseLocales('en, pt-br ,ar,en')).toEqual({ locales: ['en', 'pt-BR', 'ar'], invalid: [] });
    expect(parseLocales('en,en_US')).toEqual({ locales: [], invalid: ['en_US'] });
    expect(parseLocales(' , ')).toEqual({ locales: [], invalid: [] });
  });

  test('every option is read again, as the command line skips validate', () => {
    expect(readOptions(defaults)).toMatchObject({ locales: ['en'], routing: 'cookie', extensions: [] });
    expect(readOptions({ ...defaults, locales: 'en_US' })).toContain('Not a locale: en_US');
    expect(readOptions({ ...defaults, locales: '' })).toContain('at least one locale');
    expect(readOptions({ ...defaults, format: 'gettext' })).toContain('Unknown format');
    expect(readOptions({ ...defaults, routing: 'header' })).toContain('Unknown routing');
    expect(readOptions({ ...defaults, routing: 'translated' })).toMatchObject({ routing: 'translated' });
    expect(readOptions({ ...defaults, typegen: 'yes' })).toContain('`typegen`');
    expect(readOptions({ ...defaults, demo: undefined })).toContain('`demo`');
    expect(readOptions({ ...defaults, extensions: 'stores' })).toContain('takes a list');
    expect(readOptions({ ...defaults, extensions: ['router'] })).toContain('Unknown extension router');
  });

  test('extensions land in the order the pipe needs, whatever order they were named in', () => {
    const settings = readOptions({ ...defaults, extensions: ['stores', 'html', 'typed-access'] });
    expect(typeof settings !== 'string' && settings.extensions.map(({ id }) => id)).toEqual(['typed-access', 'html', 'stores']);
    const markdown = readOptions({ ...defaults, extensions: ['stores', 'markdown', 'typed-access'] });
    expect(typeof markdown !== 'string' && markdown.extensions.map(({ id }) => id)).toEqual(['typed-access', 'markdown', 'stores']);
    // Every format of `T` together: the structured ones take their own documents, wherever they stand.
    const formats = readOptions({ ...defaults, extensions: ['stores', 'contentful', 'prosemirror', 'portable-text', 'slate', 'markdown', 'html', 'typed-access'] });
    expect(typeof formats !== 'string' && formats.extensions.map(({ id }) => id))
      .toEqual(['typed-access', 'html', 'markdown', 'slate', 'portable-text', 'prosemirror', 'contentful', 'stores']);
  });
});

describe('setup', () => {
  const setup = (isKit: boolean, kit: string | undefined) => {
    const reasons: string[] = [];
    void addon.setup?.({
      isKit,
      dependencyVersion: (name: string) => (name === '@sveltejs/kit' ? kit : undefined),
      unsupported: (reason: string) => reasons.push(reason),
    } as unknown as Parameters<NonNullable<typeof addon.setup>>[0]);
    return reasons;
  };

  test('refuses a project without SvelteKit, or on SvelteKit 2', () => {
    expect(setup(false, undefined)).toEqual(['Requires SvelteKit']);
    expect(setup(true, '^2.20.0')).toEqual(['Requires SvelteKit 3 or newer']);
    expect(setup(true, '^3.0.0')).toEqual([]);
  });
});

/** What the add-on reads off `config`, written to `file` of a project of its own. */
const readConfig = (config: string | undefined, file = 'vite.config.ts') => {
  const cwd = path.join(TEST_DIR, 'unit-base', String(Math.abs(hash(`${file}:${config ?? ''}`))));
  fs.rmSync(cwd, { recursive: true, force: true });
  fs.mkdirSync(cwd, { recursive: true });
  if (config !== undefined) fs.writeFileSync(path.join(cwd, file), config);
  return readKitConfig(cwd);
};

describe('kit.paths.base', () => {
  const read = (config: string | undefined, file?: string) => readConfig(config, file).base;

  // Kit 3's own shape: the options of `sveltekit()` in the Vite config.
  const vite = (options: string) => `import { sveltekit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\n\n${options}\n`;
  const kit = (options: string) => vite(`export default defineConfig({ plugins: [sveltekit({ ${options} })] });`);

  test('is read where it is a literal', () => {
    expect(read(undefined)).toEqual({ known: true, value: '' });
    expect(read(kit(''))).toEqual({ known: true, value: '' });
    expect(read(kit("paths: { base: '/app' }"))).toEqual({ known: true, value: '/app' });
    expect(read(kit('paths: { base: `/docs` }'))).toEqual({ known: true, value: '/docs' });
    expect(read(kit("paths: { assets: '', base: '' }"))).toEqual({ known: true, value: '' });
    expect(read(vite('export default defineConfig({ plugins: [sveltekit()] });'))).toEqual({ known: true, value: '' });
  });

  test('is unknown wherever running the config would decide it', () => {
    expect(read(kit('paths: { base: process.env.BASE_PATH }'))).toEqual({ known: false });
    expect(read(vite("const paths = { base: '/x' };\nexport default defineConfig({ plugins: [sveltekit({ paths })] });"))).toEqual({ known: false });
    expect(read(kit('paths: { ...shared }'))).toEqual({ known: false });
    expect(read(kit('paths: { base: `/${1}` }'))).toEqual({ known: false });
    expect(read(vite("const options = { paths: { base: '/app' } };\nexport default defineConfig({ plugins: [sveltekit(options)] });"))).toEqual({ known: false });
    expect(read(vite("const options = { paths: { base: '/app' } };\nexport default defineConfig({ plugins: [sveltekit({ ...options })] });"))).toEqual({ known: false });
    // Two calls, of which either may be the one the config uses.
    expect(read(vite("export default defineConfig(({ mode }) => ({ plugins: [mode === 'x' ? sveltekit() : sveltekit({ paths: { base: '/app' } })] }));"))).toEqual({ known: false });
    expect(read(vite("export default defineConfig(({ mode }) => mode === 'x' ? { plugins: [sveltekit()] } : { plugins: [sveltekit({ paths: { base: '/app' } })] });"))).toEqual({ known: false });
    expect(read(vite("import plugins from './plugins.js';\nexport default defineConfig({ plugins });"))).toEqual({ known: false });
    expect(read('export default {')).toEqual({ known: false });
  });

  test('reads the one `sveltekit()` call wherever it is, and none of two', () => {
    expect(read(vite("const plugin = sveltekit({ paths: { base: '/app' } });\nexport default defineConfig({ plugins: [plugin] });"))).toEqual({ known: true, value: '/app' });
    expect(read(vite("const unused = sveltekit();\nexport default defineConfig({ plugins: [sveltekit({ paths: { base: '/app' } })] });"))).toEqual({ known: false });
    expect(read(vite("const k = sveltekit({ paths: { base: '/app' } });\nexport default defineConfig(({ mode }) => (mode === 'x' ? { plugins: [k] } : { plugins: [sveltekit()] }));"))).toEqual({ known: false });
    expect(read("import { defineConfig } from 'vite';\n\nexport default defineConfig({ plugins: [] });\n")).toEqual({ known: false });
  });

  test('is read off every shape of the Vite config Vite and Kit read', () => {
    const aliased = (options: string) => `import { sveltekit as kit } from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\n\n${options}\n`;
    expect(read(aliased("export default defineConfig({ plugins: [kit({ paths: { base: '/app' } } as const)] });"))).toEqual({ known: true, value: '/app' });
    const namespace = "import * as kit from '@sveltejs/kit/vite';\nimport { defineConfig } from 'vite';\n\nexport default defineConfig({ plugins: [kit.sveltekit({ paths: { base: '/app' } })] });\n";
    expect(read(namespace)).toEqual({ known: true, value: '/app' });
    for (const file of ['vite.config.mts', 'vite.config.mjs']) {
      expect(read("import { sveltekit } from '@sveltejs/kit/vite';\n\nexport default { plugins: [sveltekit({ paths: { base: '/app' } })] };\n", file)).toEqual({ known: true, value: '/app' });
    }
  });
});

describe('kit.files', () => {
  const vite = (options: string) => `import { sveltekit } from '@sveltejs/kit/vite';\n\nexport default { plugins: [sveltekit({ ${options} })] };\n`;
  const read = (options: string) => readConfig(vite(options), 'vite.config.ts');
  const at = <T>(value: T) => ({ known: true, value });

  test('takes Kit\'s defaults, under `files.src` as Kit puts them', () => {
    expect(read('').files).toEqual({
      hooksServer: at('src/hooks.server'),
      hooksUniversal: at('src/hooks'),
      params: at('src/params'),
      routes: at('src/routes'),
      appTemplate: at('src/app.html'),
    });
    expect(read('').moduleExtensions).toEqual(at(['.js', '.ts']));
    expect(read("files: { src: './app/' }").files).toEqual({
      hooksServer: at('app/hooks.server'),
      hooksUniversal: at('app/hooks'),
      params: at('app/params'),
      routes: at('app/routes'),
      appTemplate: at('app/app.html'),
    });
  });

  test('reads each path where it is a literal, and nothing where it is not', () => {
    const { files, moduleExtensions } = read("files: { hooks: { server: 'src/server-hooks', universal: `./src/universal.ts` }, params: process.env.PARAMS, appTemplate: 'src/shell.html' }, moduleExtensions: ['.js', '.ts', '.mts']");
    expect(files).toEqual({
      hooksServer: at('src/server-hooks'),
      hooksUniversal: at('src/universal.ts'),
      params: { known: false },
      routes: at('src/routes'),
      appTemplate: at('src/shell.html'),
    });
    expect(moduleExtensions).toEqual(at(['.js', '.ts', '.mts']));

    // A path Kit defaults under an unknown `files.src`, a spread and an unread `hooks` are unknown too.
    expect(read("files: { src: process.env.SRC, params: 'src/params' }").files).toEqual({
      hooksServer: { known: false },
      hooksUniversal: { known: false },
      params: at('src/params'),
      routes: { known: false },
      appTemplate: { known: false },
    });
    expect(read('files: { ...shared }').files.hooksServer).toEqual({ known: false });
    expect(read("files: { hooks, params: 'src/params' }").files).toMatchObject({ hooksServer: { known: false }, hooksUniversal: { known: false }, params: at('src/params') });
    expect(read('moduleExtensions: [...extensions]').moduleExtensions).toEqual({ known: false });
  });

  test('reads the property that wins, as JavaScript does: the last one, unless a spread follows it', () => {
    expect(read("files: { routes: 'app/routes', ...shared }").files.routes).toEqual({ known: false });
    expect(read("files: { routes: 'app/routes' }, ...overrides").files.routes).toEqual({ known: false });
    expect(read("paths: { base: '/app' }, ...overrides").base).toEqual({ known: false });
    expect(read("paths: { base: '/app', ...shared }").base).toEqual({ known: false });
    expect(read("files: { routes: 'app/routes', [key]: 'x' }").files.routes).toEqual({ known: false });
    expect(read("files: { routes: 'app/routes' }, [key]: {}").files.routes).toEqual({ known: false });
    expect(read("files: { ...shared, routes: 'app/routes' }").files.routes).toEqual(at('app/routes'));
    expect(read("files: { routes: 'one/routes', routes: 'app/routes' }").files.routes).toEqual(at('app/routes'));
    expect(read("files: { src: 'one' }, files: { src: 'app' }").files.routes).toEqual(at('app/routes'));
    expect(read("paths: { base: '/one' }, paths: { base: '/app' }").base).toEqual(at('/app'));
  });
});

describe('the `#lib` directory', () => {
  const lib = (imports: unknown, options = '') => {
    const cwd = path.join(TEST_DIR, 'unit-lib', String(Math.abs(hash(`${JSON.stringify(imports) ?? ''}:${options}`))));
    fs.rmSync(cwd, { recursive: true, force: true });
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'vite.config.ts'), `import { sveltekit } from '@sveltejs/kit/vite';\n\nexport default { plugins: [sveltekit({ ${options} })] };\n`);
    fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify(imports === undefined ? {} : { imports }));
    return readKitConfig(cwd).lib;
  };

  test('is where `#lib/*` points, else `lib` under `files.src`', () => {
    expect(lib({ '#lib': './src/lib/index.js', '#lib/*': './src/lib/*' })).toEqual({ known: true, value: 'src/lib' });
    expect(lib({ '#lib/*': './source/lib/*' }, "files: { src: 'app' }")).toEqual({ known: true, value: 'source/lib' });
    expect(lib(undefined)).toEqual({ known: true, value: 'src/lib' });
    expect(lib({ '#app/*': './src/app/*' }, "files: { src: './app/' }")).toEqual({ known: true, value: 'app/lib' });
  });

  test('is unknown where the add-on cannot map it to one directory', () => {
    expect(lib({ '#lib/*': { browser: './src/lib/browser/*', default: './src/lib/*' } })).toEqual({ known: false });
    expect(lib({ '#lib/*': ['./src/lib/*'] })).toEqual({ known: false });
    expect(lib({ '#lib/*': './src/lib/*.js' })).toEqual({ known: false });
    expect(lib({ '#lib/*': 'lib/*' })).toEqual({ known: false });
    // Node refuses a target with any of these segments past its leading `.`.
    for (const target of ['./src/../lib/*', './../lib/*', './src/./lib/*', './src//lib/*', './node_modules/lib/*', './src/%2E%2E/lib/*', './my%20src/lib/*']) {
      expect(lib({ '#lib/*': target }), target).toEqual({ known: false });
    }
    expect(lib(['./src/lib/*'])).toEqual({ known: false });
    expect(lib(undefined, 'files: { src: process.env.SRC }')).toEqual({ known: false });
  });
});

/** A directory name per config, so the cases never share one. */
function hash(text: string): number {
  let value = 0;
  for (const char of text) value = (Math.imul(31, value) + char.charCodeAt(0)) | 0;
  return value;
}

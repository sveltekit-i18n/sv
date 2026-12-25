import fs from 'node:fs';
import path from 'node:path';

import { expect as playwrightExpect, type Page } from '@playwright/test';

import own from '../../package.json' with { type: 'json' };
import { documentHref } from '../../src/generate.js';
import addon from '../../src/index.js';
import { EXTENSIONS, FORMATS, type ExtensionId } from '../../src/packages.js';
import { read, script, serve, write } from '../setup/project.js';
import { setupTest } from '../setup/suite.js';

const id = addon.id;

/** Up to five cases build and serve at once, so a page answers slower than on its own. */
const expectPage = playwrightExpect.configure({ timeout: 15_000 });

type Case = {
  locales: string[];
  format?: 'curly' | 'icu' | 'mf2' | 'i18next' | 'fluent';
  routing?: 'cookie' | 'prefix' | 'translated' | 'custom';
  typegen?: boolean;
  extensions?: ExtensionId[];
  /** `kit.paths.base`, set before the add-on runs. */
  base?: string;
  /** Moves the home page under the locale segment after the add-on runs, as its next steps ask. */
  moved?: boolean;
  /** A top-level `[slug]` page, which takes `/cs` while the home page is not under the locale segment. */
  slug?: boolean;
  /** The demo page under `[[lang=locale]]/[...rest]` too, where a visitor's pathname reaches its switcher. */
  rest?: boolean;
  /** Where `kit.files` moves the hooks and `params`, set before the add-on runs. */
  files?: { server?: string; universal?: string; params?: string };
  /** `files.src`, which the sources and the project's `#lib` move to before the add-on runs. */
  src?: string;
};

/** What each kind asks for; `defaults` states nothing, so every option takes its default. */
const CASES: Record<string, Case> = {
  defaults: { locales: ['en'] },
  cookie: { locales: ['en', 'cs'] },
  prefix: { locales: ['en', 'cs'], routing: 'prefix', slug: true },
  'prefix-base': { locales: ['en', 'cs'], routing: 'prefix', base: '/app', rest: true },
  'prefix-moved': { locales: ['en', 'cs'], routing: 'prefix', moved: true },
  translated: { locales: ['en', 'cs'], routing: 'translated' },
  'translated-base': { locales: ['en', 'cs'], routing: 'translated', base: '/app', format: 'icu', extensions: ['stores'] },
  'translated-files': { locales: ['en', 'cs'], routing: 'translated', files: { server: 'src/server-hooks', universal: 'src/universal' } },
  'prefix-files': { locales: ['en', 'cs'], routing: 'prefix', files: { params: 'src/matchers' } },
  'translated-src': { locales: ['en', 'cs'], routing: 'translated', typegen: true, src: 'app' },
  custom: { locales: ['en', 'cs'], routing: 'custom' },
  stores: { locales: ['en', 'cs'], typegen: false, extensions: ['stores'] },
  extensions: { locales: ['en', 'cs'], extensions: ['typed-access', 'html', 'stores'] },
  icu: { locales: ['en', 'cs'], format: 'icu', extensions: ['html'] },
  markdown: { locales: ['en', 'cs'], format: 'icu', extensions: ['markdown', 'stores'] },
  mf2: { locales: ['en', 'cs'], format: 'mf2' },
  i18next: { locales: ['en', 'cs'], format: 'i18next' },
  fluent: { locales: ['en', 'cs'], format: 'fluent', extensions: ['markdown'] },
  combined: { locales: ['en', 'cs'], format: 'icu', extensions: ['html', 'markdown', 'slate'] },
  structured: { locales: ['en', 'cs'], extensions: ['portable-text', 'prosemirror', 'contentful', 'stores'] },
  'fluent-documents': { locales: ['en', 'cs'], format: 'fluent', extensions: ['slate', 'portable-text', 'prosemirror', 'contentful'] },
  'typed-formats': { locales: ['en', 'cs'], extensions: ['typed-access', 'html', 'markdown', 'slate', 'prosemirror'] },
  rtl: { locales: ['en', 'pt-BR', 'ar'] },
};

const options = (type: string, { locales, format = 'curly', routing = 'cookie', typegen = true, extensions = [] }: Case) => (
  type === 'defaults' ? {} : { locales: locales.join(','), format, routing, typegen, extensions, demo: true }
);

/** `files` of Kit's options as a case states it, leaving out what keeps Kit's default. */
const kitFiles = ({ server, universal, params }: NonNullable<Case['files']>): string => {
  const entries = (pairs: [string, string | undefined][]): string[] => pairs.flatMap(([key, value]) => (value ? [`${key}: '${value}'`] : []));
  const hooks = entries([['server', server], ['universal', universal]]);
  return [...(hooks.length ? [`hooks: { ${hooks.join(', ')} }`] : []), ...entries([['params', params]])].join(', ');
};

const { test, testCases } = setupTest({ [id]: addon }, {
  kinds: Object.entries(CASES).map(([type, settings]) => ({ type, options: { [id]: options(type, settings) } })),
  filter: ({ variant }) => variant.startsWith('kit'),
  browser: true,
  preAdd: ({ addonTestCase, cwd }) => {
    // An option an app adds to `strict`, which the generated code has to pass too.
    for (const name of ['tsconfig.json', 'jsconfig.json'].filter((name) => fs.existsSync(path.join(cwd, name)))) {
      write(cwd, name, read(cwd, name).replace('"strict": true', '"strict": true,\n\t\t"noUncheckedIndexedAccess": true'));
    }
    const { base, files, src } = CASES[addonTestCase.kind.type];
    if (src) {
      fs.renameSync(path.join(cwd, 'src'), path.join(cwd, src));
      for (const name of ['tsconfig.json', 'jsconfig.json'].filter((name) => fs.existsSync(path.join(cwd, name)))) {
        write(cwd, name, read(cwd, name).replace('"include": ["src"', `"include": ["${src}"`));
      }
      const pkg = JSON.parse(read(cwd, 'package.json')) as { imports?: Record<string, string> };
      write(cwd, 'package.json', JSON.stringify({ ...pkg, imports: { '#lib': `./${src}/lib/index.js`, '#lib/*': `./${src}/lib/*` } }, null, '\t'));
    }
    const stated = [
      ...(base ? [`paths: { base: '${base}' }`] : []),
      ...(files || src ? [`files: { ${[...(src ? [`src: '${src}'`] : []), ...(files ? [kitFiles(files)] : [])].join(', ')} }`] : []),
    ];
    if (!stated.length) return;
    const file = path.join(cwd, 'vite.config.ts');
    const config = path.join(cwd, fs.existsSync(file) ? 'vite.config.ts' : 'vite.config.js');
    fs.writeFileSync(config, fs.readFileSync(config, 'utf8').replace('adapter: adapter()', ['adapter: adapter()', ...stated].join(',\n\t\t\t')));
  },
});

/** The greeting the demo renders in `locale`, as `messages()` writes it. */
const greeting = (locale: string): string => `${locale.split('-')[0] === 'en' ? '' : `[${locale}] `}Hello, World!`;

/** Text as a reader sees it: MessageFormat 2 and Fluent isolate a placeholder with bidi marks. */
const visible = (text: string | null): string => (text ?? '').replace(/[\u2066-\u2069]/g, '');

const heading = async (page: Page): Promise<string> => visible(await page.locator('h1').textContent());

/** What the parser reports for the probe's message, and what `html` and `markdown` report for theirs. */
const REPORTS = { parser: 'modifier this parser does not know', html: 'Tag <blink>', markdown: 'The image in the message' };

/**
 * A message `html` or `markdown` reports, as neither maps the node by
 * default; `markdown`'s also holds an autolink, which ICU reads as a tag, and
 * fails the message over, unless it ignores tags.
 */
const RICH = { html: 'Read <blink>this</blink>.', markdown: 'Read <https://sveltekit-i18n.github.io> and ![this](/x.png).' };

const richOf = (extensions: NonNullable<Case['extensions']>) => extensions.find((id) => id === 'html' || id === 'markdown');

/** The mark a replaced logger puts on what it writes. */
const MARK = '[app logger]';

/**
 * A page of its own that renders a message the Curly Message Format reports,
 * and with `html` or `markdown` one from `RICH`. With `replaceLogger`, the
 * logger of `#lib/i18n` marks what it writes, so the reports are seen to go
 * through it.
 */
const addReportProbe = (cwd: string, ts: boolean, { format = 'curly', extensions = [] }: Case, replaceLogger: boolean): void => {
  const stores = extensions.includes('stores');
  const curly = format === 'curly';
  const rich = richOf(extensions);

  const messages = 'src/lib/translations/en/common.json';
  write(cwd, messages, JSON.stringify({
    ...JSON.parse(read(cwd, messages)) as object,
    ...(curly ? { report: '{{v:shout}}' } : {}),
    ...(rich ? { tagged: RICH[rich] } : {}),
  }, null, '\t'));

  if (replaceLogger) {
    const i18n = `src/lib/i18n.${ts ? 'ts' : 'js'}`;
    const replaced = ts
      ? `const logger = { ...console, warn: (...args: unknown[]) => console.warn('${MARK}', ...args) };`
      : `const logger = { ...console, warn: /** @param {unknown[]} args */ (...args) => console.warn('${MARK}', ...args) };`;
    write(cwd, i18n, read(cwd, i18n).replace('const logger = console;', replaced));
  }

  const read_ = stores ? `const { ${curly ? 't' : ''}${curly && rich ? ', ' : ''}${rich ? 'instance' : ''} } = get();` : 'const i18n = get();';
  const t = stores ? '$t' : 'i18n.t';
  const T = stores ? 'instance.T' : 'i18n.T';
  write(cwd, 'src/routes/report/+page.svelte', `<script${ts ? ' lang="ts"' : ''}>
\timport { get } from '#lib/i18n.js';

\t${read_}
</script>

${curly ? `<p>{${t}('common.report', { v: 'x' })}</p>\n` : ''}${rich ? `<p><${T} key="common.tagged" /></p>\n` : ''}`);
};

/** A page typegen's schema must reject, which svelte-check then fails unless the key is refused. */
const addTypeProbe = (cwd: string): void => write(cwd, 'src/routes/typed/+page.svelte', `<script lang="ts">
\timport { get } from '#lib/i18n.js';

\tconst i18n = get();
\t// @ts-expect-error typegen's schema has no such key.
\tconst missing = i18n.t('common.nope');
</script>

<p>{missing}</p>
`);

test.concurrent.for(testCases)('sveltekit-i18n $kind.type $variant', async (testCase, { page, expect, ...ctx }) => {
  const cwd = ctx.cwd(testCase);
  const type = testCase.kind.type;
  const settings = CASES[type];
  const { locales, format = 'curly', routing = 'cookie', typegen = true, extensions = [], base = '', moved = false, slug = false, rest = false, files = {}, src = 'src' } = settings;
  const ts = testCase.variant === 'kit-ts';
  const ext = ts ? 'ts' : 'js';
  // The modules Kit reads, and only those.
  const server = files.server ?? `${src}/hooks.server`;
  const universal = files.universal ?? `${src}/hooks`;
  expect(read(cwd, `${server}.${ext}`)).toContain('#lib/i18n.js');
  if (routing === 'prefix') expect(read(cwd, `${files.params ?? `${src}/params`}.${ext}`)).toContain('locale: (param) =>');
  for (const [stated, kitDefault] of [[files.server, `${src}/hooks.server`], [files.universal, `${src}/hooks`], [files.params, `${src}/params`]]) {
    if (stated) expect(fs.existsSync(path.join(cwd, `${kitDefault}.${ext}`)), kitDefault).toBe(false);
  }

  // The files and the dependencies.
  for (const locale of locales) expect(fs.existsSync(path.join(cwd, `${src}/lib/translations/${locale}/common.json`))).toBe(true);
  // Each at the range the add-on's own suite runs against.
  const pkg = JSON.parse(read(cwd, 'package.json')) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  const ours = (dependencies: Record<string, string> = {}) => Object.fromEntries(Object.entries(dependencies).filter(([name]) => name === 'sveltekit-i18n' || name.startsWith('@sveltekit-i18n/')));
  const installed = [
    ...FORMATS.find(({ id: format_ }) => format_ === format)!.packages,
    ...EXTENSIONS.filter((extension) => extensions.includes(extension.id)).map((extension) => extension.package),
  ];
  expect(ours(pkg.dependencies)).toEqual(Object.fromEntries(installed.map((name) => [name, own.devDependencies[name]])));
  expect(ours(pkg.devDependencies)).toEqual(typegen ? { '@sveltekit-i18n/typegen': own.devDependencies['@sveltekit-i18n/typegen'] } : {});
  if (base) expect(read(cwd, `${src}/lib/i18n.${ts ? 'ts' : 'js'}`)).toContain(`basePath: '${base}',`);
  expect(read(cwd, `${src}/app.html`)).toMatch(/<html[^>]* lang="%lang%" dir="%dir%"/);
  if (typegen) expect(read(cwd, '.gitignore')).toContain(`${src}/i18n-schema.d.ts`);

  // On the messages the add-on wrote, before a probe adds its own to one locale, and
  // before a build: on a fresh clone the artifact git ignores is missing.
  const artifact = `${src}/i18n-schema.d.ts`;
  if (typegen) {
    await script(cwd, 'check:i18n');
    expect(read(cwd, artifact)).toContain("'common.greeting'");
    fs.rmSync(path.join(cwd, artifact));
  }

  // The defaults report through `console`; the extensions, `html` or `markdown` among them, through a replaced logger.
  const probed = type === 'defaults' || type === 'extensions' || type === 'markdown';
  const marked = type !== 'defaults';
  if (probed) addReportProbe(cwd, ts, settings, marked);
  if (type === 'defaults' && ts) addTypeProbe(cwd);

  // The demo's own Czech pathname, as a user translates it: the redirect sends the catch-all's there.
  const translated = routing === 'translated' ? `/${locales[1]}/ukazka/sveltekit-i18n` : undefined;
  if (translated) {
    expect(read(cwd, `${universal}.${ext}`)).toContain("export { reroute } from '#lib/i18n.js';");
    const i18n = `${src}/lib/i18n.${ts ? 'ts' : 'js'}`;
    write(cwd, i18n, read(cwd, i18n).replace(`${locales[1]}: '/${locales[1]}/demo/sveltekit-i18n'`, `${locales[1]}: '${translated}'`));
    expect(read(cwd, i18n)).toContain(translated);
    // The demo page where a visitor's pathname reaches it, as a switcher in an app's layout does.
    const demo = `${src}/routes/demo/sveltekit-i18n/+page.svelte`;
    write(cwd, `${src}/routes/[segment]/+page.svelte`, read(cwd, demo));
  }

  if (slug) write(cwd, `${src}/routes/[slug]/+page.svelte`, '<h1>Slug</h1>\n');
  if (rest) {
    // The demo page where a visitor's pathname reaches it, as a switcher in an app's layout does.
    for (const file of ['+page.svelte', `+page.${ts ? 'ts' : 'js'}`]) {
      write(cwd, `${src}/routes/[[lang=locale]]/[...rest]/${file}`, read(cwd, `${src}/routes/[[lang=locale]]/demo/sveltekit-i18n/${file}`));
    }
  }
  if (moved) {
    write(cwd, `${src}/routes/[[lang=locale]]/+page.svelte`, read(cwd, `${src}/routes/+page.svelte`));
    fs.rmSync(path.join(cwd, `${src}/routes/+page.svelte`));
  }

  const warnings: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'warning') warnings.push(message.text());
  });

  await script(cwd, 'build');
  if (typegen) expect(read(cwd, artifact)).toContain("'common.greeting'");
  if (src !== 'src') expect(fs.existsSync(path.join(cwd, 'src')), 'src').toBe(false);
  await script(cwd, 'check');

  const url = await serve(cwd, page, { expect, onTestFinished: ctx.onTestFinished });

  const origin = new URL(url).origin;
  const at = (pathname: string): string => `${origin}${base}${pathname}`;
  const [first, second] = locales;

  // sv's demo links, in the root layout, reach the page.
  await page.goto(at('/'));
  await page.getByRole('link', { name: 'sveltekit-i18n' }).click();
  await expectPage(page).toHaveURL(at('/demo/sveltekit-i18n'));
  expect(await heading(page)).toBe(greeting(first));
  await expectPage(page.locator('html')).toHaveAttribute('lang', first);

  const rich = richOf(extensions);
  const chosen = EXTENSIONS.filter(({ id: extension }) => extensions.includes(extension));
  // Each format of strings renders its own message, which names it.
  const markups = chosen.flatMap(({ markup }) => (markup ? [markup.name] : []));
  if (markups.length) {
    const link = 'a[href="https://sveltekit-i18n.github.io"]';
    await expectPage(page.locator(`p ${link}`)).toHaveText(markups.map(() => 'the documentation'));
    await expectPage(page.locator('p').filter({ has: page.locator(link) })).toHaveText(markups.map((name) => `Read the documentation, written in ${name}.`));
  }
  // Each document renders whole, its link included, and typegen registers it.
  for (const extension of chosen) {
    if (!extension.document) continue;
    await expectPage(page.locator(`a[href="${documentHref(extension)}"]`)).toHaveText(`${extension.document.name} documents`);
    if (typegen) expect(read(cwd, `${src}/i18n-schema.d.ts`)).toContain(`'common.${extension.id}'`);
  }
  // A demo document or message that a format or the parser reports warns in the browser.
  const quiet = chosen.length > 0 && !probed;
  if (quiet) expect(warnings).toEqual([]);

  if (probed) {
    expect(warnings).toEqual([]);
    await page.goto(at('/report'));
    if (rich === 'markdown') {
      await expectPage(page.locator('p a[href="https://sveltekit-i18n.github.io"]')).toHaveText('https://sveltekit-i18n.github.io');
    }
    const expected = [...(format === 'curly' ? [REPORTS.parser] : []), ...(rich ? [REPORTS[rich]] : [])];
    for (const report of expected) {
      await expectPage.poll(() => warnings.some((text) => text.includes(report) && text.startsWith(MARK) === marked)).toBe(true);
    }
    // Nothing else: a message the parser fails reports that too.
    expect(warnings.filter((text) => !expected.some((report) => text.includes(report)))).toEqual([]);
    if (type === 'defaults') return;
    await page.goto(at('/demo/sveltekit-i18n'));
  }

  if (routing === 'prefix' || routing === 'translated') {
    // The prefixed locale renders on the server, and the switcher's links move between the addresses.
    const own = translated ?? `/${second}/demo/sveltekit-i18n`;
    const response = await page.goto(at(`/${second}/demo/sveltekit-i18n`));
    expect(response!.url()).toBe(at(own));
    if (translated) {
      expect(response!.request().redirectedFrom()?.url()).toBe(at(`/${second}/demo/sveltekit-i18n`));
      // A trailing slash is dropped, and the search kept, in one redirect.
      const searched = await page.request.get(at(`/${second}/demo/sveltekit-i18n/?x=1`), { maxRedirects: 0 });
      expect(searched.status()).toBe(308);
      expect(new URL(searched.headers().location ?? '', origin).href).toBe(at(`${translated}?x=1`));
    }
    const html = await response!.text();
    expect(html).toContain(`lang="${second}"`);
    expect(visible(html)).toContain(greeting(second));
    // The home link leads to the home page: in the locale shown once a route serves it there, and at
    // the root under `routing: prefix` while the app has no home page under the locale segment. Kit
    // writes a link relative to the page, and the server's link has to be the hydrated page's.
    const kept = translated !== undefined || moved;
    const target = (kept ? at(`/${second}`) : at('/')).replace(/\/$/, '');
    const home = page.getByRole('link', { name: `[${second}] Home`, exact: true });
    const followed = async (): Promise<string> => new URL((await home.getAttribute('href')) ?? '', page.url()).href.replace(/\/$/, '');
    expect(await followed()).toBe(target);
    await page.waitForLoadState('networkidle');
    expect(await followed()).toBe(target);
    await home.click();
    await expectPage.poll(() => page.url().replace(/\/$/, '')).toBe(target);
    await expectPage(page.locator('h1')).toHaveText('Welcome to SvelteKit');
    await expectPage(page.locator('html')).toHaveAttribute('lang', kept ? second : first);

    await page.goto(at(own));
    await page.getByRole('link', { name: first, exact: true }).click();
    await expectPage(page).toHaveURL(at('/demo/sveltekit-i18n'));
    expect(await heading(page)).toBe(greeting(first));
    await expectPage(page.locator('html')).toHaveAttribute('lang', first);

    if (translated) await expectPage(page.getByRole('link', { name: second, exact: true })).toHaveAttribute('hreflang', second);
    await page.getByRole('link', { name: second, exact: true }).click();
    await expectPage(page).toHaveURL(at(own));
    await expectPage.poll(() => heading(page)).toBe(greeting(second));

    if (translated) {
      // A pathname that looks like a URL scheme renders its switcher, on the server and in the browser.
      for (const [pathname, locale] of [['/a:b', first], [`/${second}/a:b`, second]]) {
        const visited = await page.goto(at(pathname));
        expect(visited!.status()).toBe(200);
        expect(await heading(page)).toBe(greeting(locale));
        await expectPage(page.getByRole('link', { name: first, exact: true })).toHaveAttribute('href', `${base}/a:b`);
        await expectPage(page.getByRole('link', { name: second, exact: true })).toHaveAttribute('href', `${base}/${second}/a:b`);
      }
    }
    if (rest) {
      // A pathname is no route ID: brackets and parentheses are the visitor's segments, on the server and
      // in the browser, a pathname that starts with two slashes links on this site, and a locale segment
      // the `locale` matcher reads decoded (`/c%73`) is that locale.
      const encoded = `${second.slice(0, -1)}%${second.charCodeAt(second.length - 1).toString(16)}`;
      for (const [pathname, locale, path_] of [
        ['/[x]', first, '/[x]'], [`/${second}/[x]`, second, '/[x]'], ['/(x)', first, '/(x)'], [`/${second}/(x)`, second, '/(x)'], ['//x', first, '/x'],
        [`/${encoded}/x`, second, '/x'],
      ]) {
        const visited = await page.goto(at(pathname));
        expect(visited!.status()).toBe(200);
        expect(await heading(page)).toBe(greeting(locale));
        const served = await visited!.text();
        for (const prefix of ['', `/${second}`]) expect(served).toContain(`href="${base}${prefix}${path_}"`);
        await page.waitForLoadState('networkidle');
        await expectPage(page.getByRole('link', { name: first, exact: true })).toHaveAttribute('href', `${base}${path_}`);
        await expectPage(page.getByRole('link', { name: second, exact: true })).toHaveAttribute('href', `${base}/${second}${path_}`);
      }
    }
    return;
  }

  // The switcher changes the locale in place, once the page has hydrated: a click before that does nothing.
  const target = locales.at(-1)!;
  await expectPage(async () => {
    await page.getByRole('button', { name: target, exact: true }).click();
    expect(await heading(page)).toBe(greeting(target));
  }).toPass({ timeout: 15_000 });
  await expectPage(page.locator('html')).toHaveAttribute('lang', target);
  if (target === 'ar') await expectPage(page.locator('html')).toHaveAttribute('dir', 'rtl');

  // The cookie carries the choice to the next request; the custom stub keeps none.
  const response = await page.reload();
  const html = await response!.text();
  const rendered = routing === 'cookie' ? target : first;
  expect(html).toContain(`lang="${rendered}"`);
  expect(visible(html)).toContain(greeting(rendered));
  if (rendered === 'ar') expect(html).toContain('dir="rtl"');
  if (quiet) expect(warnings).toEqual([]);
});

import { describe, expect, test } from 'vitest';

import { demoLoad, demoPage } from '../../src/generate.js';
import { readOptions, type Settings } from '../../src/options.js';

const settings = (routing: string, extensions: string[] = []): Settings => {
  const read = readOptions({ locales: 'en,cs', format: 'curly', routing, typegen: true, extensions, demo: true });
  if (typeof read === 'string') throw new Error(read);
  return read;
};

describe('demo page', () => {
  // Without type information, `svelte/no-navigation-without-resolve` passes an
  // app's own link only when its `href` is a `resolve()` call or names one, so
  // every link of the page is held to the call itself. A link to a visitor's
  // pathname, the switcher of a translated or a prefixed page, takes
  // `localizeHref` instead, on a line the rule is disabled for: `resolve()`
  // would read it as a route ID.
  test.each(['cookie', 'prefix', 'translated', 'custom'].flatMap((routing) => (
    (['ts', 'js'] as const).flatMap((language) => [[], ['stores']].map((extensions) => ({ routing, language, extensions })))
  )))('each link resolves where it is: $routing, $language, $extensions', ({ routing, language, extensions }) => {
    const page = demoPage(settings(routing, extensions), language);
    const links = [...page.matchAll(/^(.*)\n.*<a href=\{(.*?)\}(?= (?:hreflang|aria-current)=|>)/gm)].map(([, before, href]) => ({ before, href }));
    expect(links.length).toBeGreaterThan(0);
    expect(links).toHaveLength(page.match(/<a\b/g)?.length ?? 0);
    for (const { before, href } of links) {
      if (routing === 'translated' || (routing === 'prefix' && href.includes('target'))) {
        expect(href).toMatch(/^localizeHref\(.*\)$/);
        expect(before.trim()).toBe('<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->');
      } else {
        expect(href).toMatch(/^resolve\(.*\)$/);
        expect(before).not.toContain('eslint-disable');
      }
    }
    expect(page.includes("import { resolve } from '$app/paths';")).toBe(routing !== 'translated');
    if (routing === 'prefix') expect(links.filter(({ href }) => href.startsWith('localizeHref('))).toHaveLength(1);
  });
});

describe('demo page under routing: prefix', () => {
  // `/cs` answers only once a home page sits under the locale segment, which the
  // app can move there after the add-on ran, so the page's load decides the link.
  const link = (language: 'ts' | 'js'): string | undefined => demoPage(settings('prefix'), language).split('\n').find((line) => line.includes("'common.nav.home'"));

  test('links home as its load says, cast to a pathname of the app', () => {
    expect(link('ts')).toMatchInlineSnapshot('"<p><a href={resolve(data.home as Path)}>{i18n.t(\'common.nav.home\')}</a></p>"');
    expect(link('js')).toMatchInlineSnapshot('"<p><a href={resolve(/** @type {import(\'$app/types\').Path} */ (data.home))}>{i18n.t(\'common.nav.home\')}</a></p>"');
    expect(demoPage(settings('prefix'), 'ts')).toContain('let { data }: PageProps = $props();');
    expect(demoPage(settings('prefix'), 'js')).toContain("/** @type {import('./$types').PageProps} */\n\tlet { data } = $props();");
  });

  test('its load keeps the locale where a route serves the home page under the locale segment', () => {
    expect(demoLoad('ts')).toMatchInlineSnapshot(`
      "import { match, resolve } from '$app/paths';
      import type { Path } from '$app/types';

      import { localeOf, pathOf } from '#lib/locale.js';
      import type { PageLoad } from './$types';

      // The home page under \`[[lang=locale]]\`, groups above and below it included.
      // Another route that takes \`/cs\`, such as \`[slug]\`, is not the home page.
      const HOME = /^(?:\\/\\([^/]*\\))*\\/\\[\\[lang=locale\\]\\](?:\\/\\([^/]*\\))*$/;

      // \`/cs\` serves the home page only once it sits under \`[[lang=locale]]\`, so the
      // link keeps the locale where that route matches, and goes to the root otherwise.
      export const load: PageLoad = async ({ url }) => {
      	const prefixed = pathOf('/', localeOf(url.pathname));
      	const found = await match(resolve(prefixed as Path)).catch(() => null);
      	return { home: found && HOME.test(found.id) ? prefixed : '/' };
      };
      "
    `);
    expect(demoLoad('js')).toMatchInlineSnapshot(`
      "import { match, resolve } from '$app/paths';

      import { localeOf, pathOf } from '#lib/locale.js';

      // The home page under \`[[lang=locale]]\`, groups above and below it included.
      // Another route that takes \`/cs\`, such as \`[slug]\`, is not the home page.
      const HOME = /^(?:\\/\\([^/]*\\))*\\/\\[\\[lang=locale\\]\\](?:\\/\\([^/]*\\))*$/;

      // \`/cs\` serves the home page only once it sits under \`[[lang=locale]]\`, so the
      // link keeps the locale where that route matches, and goes to the root otherwise.
      /** @type {import('./$types').PageLoad} */
      export const load = async ({ url }) => {
      	const prefixed = pathOf('/', localeOf(url.pathname));
      	const found = await match(resolve(/** @type {import('$app/types').Path} */ (prefixed))).catch(() => null);
      	return { home: found && HOME.test(found.id) ? prefixed : '/' };
      };
      "
    `);
  });

  test('only the locale segment, with groups above and below it, is the home page', () => {
    const source = /^const HOME = \/(.*)\/;$/m.exec(demoLoad('ts'))?.[1];
    const home = new RegExp(source ?? '(?!)');
    for (const id of ['/[[lang=locale]]', '/(app)/[[lang=locale]]', '/[[lang=locale]]/(home)', '/(a)/(b)/[[lang=locale]]/(c)/(d)']) expect(home.test(id), id).toBe(true);
    for (const id of ['/', '/[slug]', '/[[slug]]', '/[[lang=locale]]/about', '/about/[[lang=locale]]', '/[[lang=locale]]/[slug]', '/[...rest]']) expect(home.test(id), id).toBe(false);
  });
});

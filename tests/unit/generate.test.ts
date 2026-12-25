import { describe, expect, test } from 'vitest';

import { demoLoad, demoPage, i18nModule, messages, typegenOptions } from '../../src/generate.js';
import { readOptions, type Settings } from '../../src/options.js';

const settings = (routing: string, extensions: string[] = [], format = 'curly'): Settings => {
  const read = readOptions({ locales: 'en,cs', format, routing, typegen: true, extensions, demo: true });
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

describe('formats of T', () => {
  test('markdown beside html takes the keys under its own name, which a comment says', () => {
    const module = i18nModule(settings('cookie', ['html', 'markdown', 'slate']), 'ts', undefined);
    expect(module.split('\n').filter((line) => line.startsWith('//') || line.includes('defineI18n(')).slice(-3).join('\n')).toMatchInlineSnapshot(`
      "// \`T\` renders the keys under \`common.markdown.\` with \`markdown\`, and every
      // other message that is no document with \`html\`.
      export const { handle, load, use, get } = defineI18n({ ...config, extensions: [html({ onReport }), markdown({ onReport, match: [/^common\\.markdown\\./] }), slate({ onReport })] }, {"
    `);
    // Under a routing whose exports carry a comment of their own, a blank comment line keeps the two apart.
    const separated = (routing: string): string => {
      const lines = i18nModule(settings(routing, ['html', 'markdown']), 'ts', undefined).split('\n');
      const at = lines.findIndex((line) => line.includes('other message that is no document'));
      return lines.slice(at, at + 3).join('\n');
    };
    expect(separated('prefix')).toMatchInlineSnapshot(`
      "// other message that is no document with \`html\`.
      //
      // \`localizeHref\` gives a path as a link's \`href\`, under the base path."
    `);
    expect(separated('translated')).toMatchInlineSnapshot(`
      "// other message that is no document with \`html\`.
      //
      // \`reroute\` goes in the universal hooks; \`delocalize\` and"
    `);
    // Alone, each renders every message, without a `match`.
    expect(i18nModule(settings('cookie', ['markdown']), 'ts', undefined)).toContain('extensions: [markdown({ onReport })]');
    expect(i18nModule(settings('cookie', ['html']), 'ts', undefined)).not.toContain('renders the keys under');
  });

  test('the demo holds a message per format of strings and a document per structured format', () => {
    expect(messages(settings('cookie', ['html', 'markdown', 'slate', 'portable-text', 'prosemirror', 'contentful']), 'cs')).toMatchInlineSnapshot(`
      {
        "contentful": {
          "content": [
            {
              "content": [
                {
                  "content": [
                    {
                      "data": {},
                      "marks": [],
                      "nodeType": "text",
                      "value": "[cs] Contentful documents",
                    },
                  ],
                  "data": {
                    "uri": "https://github.com/sveltekit-i18n/extensions/tree/master/extension-contentful",
                  },
                  "nodeType": "hyperlink",
                },
              ],
              "data": {},
              "nodeType": "paragraph",
            },
          ],
          "data": {},
          "nodeType": "document",
        },
        "docs": "[cs] Read <a href="https://sveltekit-i18n.github.io">the documentation</a>, written in HTML.",
        "greeting": "[cs] Hello, {{name}}!",
        "markdown.docs": "[cs] Read [the documentation](https://sveltekit-i18n.github.io), written in Markdown.",
        "nav.home": "[cs] Home",
        "portable-text": [
          {
            "_type": "block",
            "children": [
              {
                "_type": "span",
                "marks": [
                  "docs",
                ],
                "text": "[cs] Portable Text documents",
              },
            ],
            "markDefs": [
              {
                "_key": "docs",
                "_type": "link",
                "href": "https://github.com/sveltekit-i18n/extensions/tree/master/extension-portable-text",
              },
            ],
            "style": "normal",
          },
        ],
        "prosemirror": {
          "content": [
            {
              "content": [
                {
                  "marks": [
                    {
                      "attrs": {
                        "href": "https://github.com/sveltekit-i18n/extensions/tree/master/extension-prosemirror",
                      },
                      "type": "link",
                    },
                  ],
                  "text": "[cs] ProseMirror documents",
                  "type": "text",
                },
              ],
              "type": "paragraph",
            },
          ],
          "type": "doc",
        },
        "slate": [
          {
            "children": [
              {
                "children": [
                  {
                    "text": "[cs] Slate documents",
                    "type": "text",
                  },
                ],
                "type": "link",
                "url": "https://github.com/sveltekit-i18n/extensions/tree/master/extension-slate",
              },
            ],
            "type": "paragraph",
          },
        ],
      }
    `);
  });

  test('the demo page renders each, a document outside a paragraph', () => {
    const page = demoPage(settings('cookie', ['html', 'markdown', 'portable-text', 'stores']), 'ts');
    expect(page.split('\n').filter((line) => line.includes('.T ')).join('\n')).toMatchInlineSnapshot(`
      "<p><instance.T key="common.docs" /></p>
      <p><instance.T key="common.markdown.docs" /></p>
      <instance.T key="common.portable-text" />"
    `);
  });

  test('typegen reads the documents of the structured formats', () => {
    expect(typegenOptions(settings('cookie', ['markdown', 'slate', 'contentful'], 'icu'))).toMatchInlineSnapshot('"extractParams: { from: \'@sveltekit-i18n/parser-icu\', options: { ignoreTag: true } }, extractSelectors: { from: \'@sveltekit-i18n/parser-icu\', options: { ignoreTag: true } }, documents: [{ from: \'@sveltekit-i18n/extension-slate\' }, { from: \'@sveltekit-i18n/extension-contentful\' }]"');
    expect(typegenOptions(settings('cookie', ['html']))).toMatchInlineSnapshot('"extractParams: { from: \'sveltekit-i18n\' }, extractSelectors: { from: \'sveltekit-i18n\' }"');
  });

  test('typegen reads the selectors only through a parser that ships an extractor', () => {
    expect(typegenOptions(settings('cookie', [], 'i18next'))).toMatchInlineSnapshot('"extractParams: { from: \'@sveltekit-i18n/parser-i18next\' }"');
  });
});

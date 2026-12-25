import type { Settings } from './options.js';
import type { Extension } from './packages.js';

type Language = 'ts' | 'js';

const tab = (text: string, depth = 1): string => text.split('\n').map((line) => (line ? `${'\t'.repeat(depth)}${line}` : line)).join('\n');

const quote = (value: string): string => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

const list = (values: string[]): string => `[${values.map(quote).join(', ')}]`;

/** The demo's messages and documents live in this namespace, the one the config loads. */
const NAMESPACE = 'common';

const DOCS = 'https://sveltekit-i18n.github.io';

/** `html` and `markdown`, which render a message that is a string with `T`. */
const strings = ({ extensions }: Settings): Extension[] => extensions.filter(({ markup }) => markup);

/**
 * The keys a format of strings renders beside another, under its own name:
 * `T` takes a message with the format applied first unless a later one's
 * `match` takes it, so every one but the first needs a `match`.
 */
const matched = (settings: Settings, extension: Extension): string | undefined => (
  strings(settings).indexOf(extension) > 0 ? `${NAMESPACE}.${extension.id}.` : undefined
);

/** What `extensions: [ … ]` holds for `extension`, with the `match` it needs beside the formats before it. */
const expression = (settings: Settings, extension: Extension): string => {
  const prefix = matched(settings, extension);
  return prefix ? `${extension.importName}({ onReport, match: [/^${prefix.replace(/[.-]/g, '\\$&')}/] })` : extension.expression;
};

/**
 * The demo's keys under the namespace, one per format of `T`: the message of
 * the first format of strings, under its `match` that of the second, and a
 * document of each structured format under the format's name.
 */
const demoKeys = (settings: Settings): { key: string; extension: Extension }[] => settings.extensions.flatMap((extension) => {
  if (extension.markup) return [{ key: `${matched(settings, extension) ?? `${NAMESPACE}.`}docs`, extension }];
  if (extension.document) return [{ key: `${NAMESPACE}.${extension.id}`, extension }];
  return [];
});

/** Where the demo's document of `extension` links: the extension's own docs. */
export const documentHref = (extension: Extension): string => `https://github.com/sveltekit-i18n/extensions/tree/master/extension-${extension.id}`;

/** Whether ICU reads `<…>` as text: `html`'s tags, and `markdown`'s autolinks and raw HTML, are not ICU's. */
const ignoreTag = (settings: Settings): boolean => settings.format.id === 'icu' && strings(settings).length > 0;

/** The parser's options. */
const parserOptions = (settings: Settings): string => (ignoreTag(settings) ? '{ onReport, ignoreTag: true }' : '{ onReport }');

/** What typegen's `extractParams` and `extractSelectors` get: the parser's package, and the parser's options where they change what a message names. */
const extractor = (settings: Settings): string => {
  const options = ignoreTag(settings) ? ', options: { ignoreTag: true }' : '';
  return `{ from: ${quote(settings.format.from)}${options} }`;
};

/**
 * typegen's options past `config`: `extractParams`, `extractSelectors` where
 * the parser ships one, and the detectors of the structured formats in
 * `documents`, without which a document's key is no key of `T`'s.
 */
export const typegenOptions = (settings: Settings): string => {
  const documents = settings.extensions.filter(({ document }) => document);
  return [
    `extractParams: ${extractor(settings)}`,
    ...(settings.format.selectors ? [`extractSelectors: ${extractor(settings)}`] : []),
    ...(documents.length ? [`documents: [${documents.map((extension) => `{ from: ${quote(extension.package)} }`).join(', ')}]`] : []),
  ].join(', ');
};

/** A locale to name in a comment's example path. */
const example = (locales: string[]): string => locales[1] ?? 'de';

/** A locale as an object key: bare where it can be. */
const key = (locale: string): string => (/^[A-Za-z_$][\w$]*$/.test(locale) ? locale : quote(locale));

/** An entry of the `pathnames` table: the default locale's pathname as it is, every other locale's under its own prefix. */
const entry = (locales: string[], pathname: string): string => `${quote(pathname)}: { ${locales
  .map((locale, index) => `${key(locale)}: ${quote(index ? `/${locale}${pathname}` : pathname)}`)
  .join(', ')} },`;

/** `text` as line comments of at most `width` columns. */
const comment = (text: string, width = 78): string => text.split(' ').reduce<string[]>((lines, word) => {
  const last = lines.at(-1);
  if (last !== undefined && `${last} ${word}`.length <= width) return [...lines.slice(0, -1), `${last} ${word}`];
  return [...lines, `// ${word}`];
}, []).join('\n');

/** The `pathnames` option: the demo's entry, to translate, and a catch-all that gives every other pathname a locale. */
const pathnames = ({ locales, demo }: Settings): string => {
  const [first, ...others] = locales;
  const rest = others.length === 1
    ? `in \`${first}\`, and under \`/${others[0]}\` in \`${others[0]}\``
    : others.length ? `in \`${first}\`, and under \`/<locale>\` in every other locale` : '';
  const sample = others.length
    ? `{ ${key(first)}: '/about', ${key(others[0])}: '/${others[0]}/${others[0] === 'cs' ? 'o-nas' : '…'}' }`
    : `{ ${key(first)}: '/…' }`;
  return `${comment(`Each page's pathname per locale. A page whose segments are translated takes an entry of its own, such as \`'/about': ${sample}\`${demo ? ", and the demo's is there to translate" : ''}: the redirect in \`hooks.server\` then sends the pathname the catch-all gave it to the new one. The catch-all serves every other page at its own pathname${rest ? ` ${rest}` : ''}.`)}
pathnames: translatePathnames({
${tab([...(demo ? [entry(locales, '/demo/sveltekit-i18n')] : []), entry(locales, '/[...rest]')].join('\n'))}
}),`;
};

const preferredLocale = ({ routing, locales }: Settings): string => {
  if (routing === 'prefix') {
    return `// The locale is in the path: \`/about\` is the default locale's, \`/${example(locales)}/about\`
// another's. The path, not \`params\`: a root error page matched no route.
preferredLocale: (event) => localeOf(event.url.pathname),`;
  }
  if (routing === 'custom') {
    return `// What \`handle\` in \`hooks.server\` put in \`event.locals\`. A root error page
// rendered in the browser without the server's data has no \`locals\`.
preferredLocale: (event) => event.locals?.lang,`;
  }
  return `// The locale the visitor chose before, which the demo's switcher keeps in
// this cookie. \`Accept-Language\` decides when there is none.
preferredLocale: (event) => event.cookies?.get('lang'),`;
};

/** `$lib/i18n`: the config typegen reads, and the wiring `/kit` builds from it. */
export const i18nModule = (settings: Settings, language: Language, basePath: string | undefined): string => {
  const { format, extensions, locales, routing } = settings;
  const ts = language === 'ts';

  const imports = [
    ...(ts && !format.parser ? [`import type { Config } from ${quote(format.from)};`] : []),
    `import { defineI18n${routing === 'translated' ? ', translatePathnames' : ''} } from ${quote(format.kit)};`,
    ...(format.parser ? [`import parser${ts ? ', { type Config }' : ''} from ${quote(format.from)};`] : []),
    ...extensions.map((extension) => `import ${extension.importName} from ${quote(extension.package)};`),
    ...(routing === 'prefix' ? ['', "import { localeOf } from '#lib/locale.js';"] : []),
  ];

  const config = [
    `defaultLocale: ${quote(locales[0])},`,
    ...(basePath ? [`// \`kit.paths.base\`, which every route the core matches starts with.\nbasePath: ${quote(basePath)},`] : []),
    'log: { logger },',
    format.parser ? `parser: parser(${parserOptions(settings)}),` : 'parserOptions: { onReport },',
    'loaders: [',
    tab(`{
\tlocale: ${list(locales)},
\tnamespace: 'common',
\tloader: async ({ locale, namespace }) => (await import(\`./translations/\${locale}/\${namespace}.json\`)).default,
},`),
    '],',
  ];

  const input = extensions.length
    ? `{ ...config, extensions: [${extensions.map((extension) => expression(settings, extension)).join(', ')}] }`
    : 'config';

  const [first, ...others] = strings(settings);
  const formats = others.map((extension) => comment(`\`T\` renders the keys under \`${matched(settings, extension)}\` with \`${extension.id}\`, and every other message that is no document with \`${first.id}\`.`)).join('\n');
  // A blank comment line keeps it apart from the comment on the exports that follows it.
  const separator = routing === 'prefix' || routing === 'translated' ? '\n//\n' : '\n';

  const wiring = (formats ? `${formats}${separator}` : '') + (routing === 'translated'
    ? `// \`reroute\` goes in the universal hooks; \`delocalize\` and
// \`localizePath\` give a page's canonical path and its pathname in a locale,
// and \`localizeHref\` that pathname as a link's \`href\`, under the base path.
export const { handle, load, use, get, reroute, delocalize, localizePath, localizeHref } = defineI18n(${input}, {
${tab(pathnames(settings))}
});`
    : `${routing === 'prefix' ? `// \`localizeHref\` gives a path as a link's \`href\`, under the base path.
export const { handle, load, use, get, localizeHref }` : 'export const { handle, load, use, get }'} = defineI18n(${input}, {
${tab(preferredLocale(settings))}
});`);

  return `${imports.join('\n')}

// Where the core's logs and every report go. Replace it to route them all
// elsewhere; \`log.level\` and \`log.prefix\` apply to the core's logs only.
const logger = console;
${ts ? '' : '/** @param {{ message: string }} report */\n'}const onReport = (report${ts ? ': { message: string }' : ''}) => logger.warn(report.message, report);

${ts ? '' : `/** @satisfies {import(${quote(format.from)}).Config} */\n`}export const config = {
${tab(config.join('\n'))}
}${ts ? ' as const satisfies Config' : ''};

${wiring}
`;
};

/** `$lib/locale`, as `examples/locale-router-advanced` has it, with `kit.paths.base` stripped where there is one. */
export const localeModule = (locales: string[], language: Language, basePath: string | undefined): string => {
  const ts = language === 'ts';
  const t = (type: string): string => (ts ? `: ${type}` : '');
  const doc = (lines: string[]): string => (ts ? '' : `/**\n${lines.map((line) => ` * ${line}`).join('\n')}\n */\n`);

  const base = basePath
    ? `
/** \`kit.paths.base\`, which every pathname the app reads starts with. */
const BASE = ${quote(basePath)};

${doc(['@param {string} pathname'])}const withoutBase = (pathname${t('string')})${t('string')} =>
\tpathname === BASE || pathname.startsWith(\`\${BASE}/\`) ? pathname.slice(BASE.length) || '/' : pathname;
`
    : '';
  const path = basePath ? 'withoutBase(pathname)' : 'pathname';
  const segment = 'The first segment as the `locale` matcher of `params` receives it: decoded, so a percent-encoded spelling of a locale reads as that locale here too.';
  const route = 'The path without its locale prefix, however it is spelled, which a link puts under another locale. One leading slash: `//x` would link another host.';

  return `export const DEFAULT_LOCALE = ${quote(locales[0])};

export const LOCALES = ${ts ? `${list(locales)} as const` : `/** @type {const} */ (${list(locales)})`};

${ts ? 'export type Locale = (typeof LOCALES)[number];' : '/** @typedef {(typeof LOCALES)[number]} Locale */'}

/** The locales that appear in the URL. The default one deliberately does not. */
export const PREFIXED = LOCALES.filter((locale) => locale !== DEFAULT_LOCALE);

${doc(['@param {string} value', '@returns {value is Locale}'])}export const isPrefixed = (value${t('string')})${t('value is Locale')} =>
\t${ts ? '(PREFIXED as readonly string[])' : '/** @type {readonly string[]} */ (PREFIXED)'}.includes(value);

${doc(['@param {string} locale'])}export const prefixOf = (locale${t('string')})${t('string')} => (locale === DEFAULT_LOCALE ? '' : \`/\${locale}\`);
${base}
${ts ? `/** ${segment} */\n` : ''}${doc([segment, '@param {string} pathname'])}const segmentOf = (pathname${t('string')})${t('string')} => {
\tconst [, segment = ''] = ${path}.split('/');
\ttry {
\t\treturn decodeURIComponent(segment);
\t} catch {
\t\treturn segment;
\t}
};

${doc(['@param {string} pathname', '@returns {Locale}'])}export const localeOf = (pathname${t('string')})${t('Locale')} => {
\tconst segment = segmentOf(pathname);
\treturn isPrefixed(segment) ? segment : DEFAULT_LOCALE;
};

${ts ? `/** ${route} */\n` : ''}${doc([route, '@param {string} pathname', '@param {string} locale'])}export const routeOf = (pathname${t('string')}, locale${t('string')})${t('string')} => {
\tconst path = ${path};
\treturn (prefixOf(locale) ? path.replace(/^\\/[^/]*/, '') : path).replace(/^\\/+/, '/') || '/';
};

${ts ? `/** \`route\` under \`locale\`'s prefix: \`/${example(locales)}/about\`, and \`/about\` in the default locale. */\n` : ''}${doc([`\`route\` under \`locale\`'s prefix: \`/${example(locales)}/about\`, and \`/about\` in the default locale.`, '@param {string} route', '@param {string} locale'])}export const pathOf = (route${t('string')}, locale${t('string')})${t('string')} =>
\t\`\${prefixOf(locale)}\${route === '/' ? '' : route}\` || '/';
`;
};

/**
 * The `params` file, importing the locale helpers from `from`: with their own
 * extension, since Kit's build imports `params` with Node itself, which maps
 * no `.js` to the `.ts` beside it.
 */
export const paramsModule = (from: string): string => `import { defineParams } from '@sveltejs/kit/params';

${from.endsWith('.ts') ? `// \`.ts\`, not \`.js\`: the build imports this file with Node itself, which maps
// no \`.js\` to the \`.ts\` beside it.
` : ''}import { isPrefixed } from '${from}';

export const params = defineParams({
\t// Only the prefixed locales match. The default locale has no segment at all,
\t// so accepting it here would give every page two addresses, and accepting
\t// anything would let the optional segment swallow \`/about\`.
\tlocale: (param) => (isPrefixed(param) ? param : undefined),
});
`;

/** The demo's messages, in English: marked for translating in a locale of any other language. */
export const messages = (settings: Settings, locale: string): Record<string, unknown> => {
  const mark = locale.split('-')[0] === 'en' ? '' : `[${locale}] `;
  return {
    greeting: `${mark}${settings.format.greeting('Hello')}`,
    'nav.home': `${mark}Home`,
    ...Object.fromEntries(demoKeys(settings).map(({ key, extension }) => [
      key.slice(NAMESPACE.length + 1),
      extension.markup
        ? `${mark}Read ${extension.markup.of({ text: 'the documentation', href: DOCS })}, written in ${extension.markup.name}.`
        : extension.document?.of({ text: `${mark}${extension.document.name} documents`, href: documentHref(extension) }),
    ])),
  };
};

/**
 * The prefixed demo page's load: its home link, which keeps the locale shown
 * only where the home page is served under the locale segment, and goes to the
 * root otherwise. It runs on the server too, so a page without JavaScript and
 * a prerendered one get the link the browser would.
 */
export const demoLoad = (language: Language): string => {
  const ts = language === 'ts';
  return `import { match, resolve } from '$app/paths';
${ts ? "import type { Path } from '$app/types';\n" : ''}
import { localeOf, pathOf } from '#lib/locale.js';
${ts ? "import type { PageLoad } from './$types';\n" : ''}
// The home page under \`[[lang=locale]]\`, groups above and below it included.
// Another route that takes \`/cs\`, such as \`[slug]\`, is not the home page.
const HOME = /^(?:\\/\\([^/]*\\))*\\/\\[\\[lang=locale\\]\\](?:\\/\\([^/]*\\))*$/;

// \`/cs\` serves the home page only once it sits under \`[[lang=locale]]\`, so the
// link keeps the locale where that route matches, and goes to the root otherwise.
${ts ? 'export const load: PageLoad = async ({ url }) => {' : "/** @type {import('./$types').PageLoad} */\nexport const load = async ({ url }) => {"}
\tconst prefixed = pathOf('/', localeOf(url.pathname));
\tconst found = await match(resolve(${ts ? 'prefixed as Path' : "/** @type {import('$app/types').Path} */ (prefixed)"})).catch(() => null);
\treturn { home: found && HOME.test(found.id) ? prefixed : '/' };
};
`;
};

export const json = (data: Record<string, unknown>): string => `${JSON.stringify(data, null, '\t')}\n`;

/** What lets a link through eslint-plugin-svelte's `no-navigation-without-resolve`, which takes only a `resolve()` call. */
const UNRESOLVED = '<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -->';

/**
 * The demo page: a translated greeting and a language switcher, read the way
 * the selected extensions hand the instance out. Under `routing: prefix`, its
 * home link is the one `demoLoad` gives it.
 */
export const demoPage = (settings: Settings, language: Language): string => {
  const ts = language === 'ts';
  const { routing, extensions } = settings;
  const stores = extensions.some(({ id }) => id === 'stores');
  const formats = demoKeys(settings);
  const docs = formats.length > 0;

  const routed = routing === 'prefix' || routing === 'translated';
  const imports = [
    ...(routing === 'translated' ? [] : ["import { resolve } from '$app/paths';"]),
    ...(routed ? ["import { page } from '$app/state';"] : []),
    ...(routing === 'prefix' && ts ? ["import type { Path } from '$app/types';", "import type { PageProps } from './$types';"] : []),
    '',
    routing === 'translated'
      ? "import { delocalize, get, localizeHref } from '#lib/i18n.js';"
      : `import { get${routing === 'prefix' ? ', localizeHref' : ''} } from '#lib/i18n.js';`,
    ...(routing === 'prefix' ? ["import { LOCALES, localeOf, pathOf, routeOf } from '#lib/locale.js';"] : []),
  ];

  const t = stores ? '$t' : 'i18n.t';
  // Only what the page reads: a linter rejects an unused binding.
  const members = ['t', ...(routing === 'prefix' ? [] : ['locale', 'locales']), ...(docs ? ['instance'] : [])];
  const read = stores ? `const { ${members.join(', ')} } = get();` : 'const i18n = get();';
  const each = stores ? '$locales' : 'i18n.locales';
  const active = stores ? '$locale' : 'i18n.locale';
  const path = (expression: string): string => (ts ? `${expression} as Path` : `/** @type {import('$app/types').Path} */ (${expression})`);

  let script: string;
  let switcher: string;
  let home: string;

  if (routing === 'translated') {
    script = `${read}

// \`localizeHref\` gives a page's pathname in a locale with the base path, so a
// link takes it as it is: \`resolve()\` would read the visitor's pathname, and
// throws on one that looks like a URL scheme, such as \`/a:b\`.`;
    switcher = `{#each ${each} as target (target)}
\t${UNRESOLVED}
\t<a href={localizeHref(delocalize(page.url).path, target)} hreflang={target} aria-current={target === ${active} ? 'page' : undefined}>{target}</a>
{/each}`;
    home = `localizeHref('/', ${active})`;
  } else if (routing === 'prefix') {
    script = `${ts ? 'let { data }: PageProps = $props();' : "/** @type {import('./$types').PageProps} */\nlet { data } = $props();"}

${read}

const current = $derived(localeOf(page.url.pathname));
const route = $derived(routeOf(page.url.pathname, current));

// \`localizeHref\` gives a path with the base path, so a link takes it as it
// is: \`resolve()\` would read the visitor's pathname as a route ID, with
// \`[x]\` as a parameter and \`(x)\` as a group.`;
    switcher = `{#each LOCALES as target (target)}
\t${UNRESOLVED}
\t<a href={localizeHref(pathOf(route, target), target)} aria-current={target === current ? 'page' : undefined}>{target}</a>
{/each}`;
    home = `resolve(${path('data.home')})`;
  } else {
    const set = stores ? 'locale.set(target)' : 'i18n.locale = target';
    const persist = routing === 'cookie'
      ? `// Kept in the \`lang\` cookie, which \`preferredLocale\` in \`#lib/i18n\` reads on
// the next request; the page switches right away.
${ts ? 'const choose = (target: string) => {' : '/** @param {string} target */\nconst choose = (target) => {'}
\tdocument.cookie = \`lang=\${target}; path=/; max-age=31536000; samesite=lax\`;
\t${set};
};`
      : `// Switches this tab only. Keep the choice where \`handle\` in \`hooks.server\`
// reads it (the user's profile), so the next request gets it too.
${ts ? 'const choose = (target: string) => {' : '/** @param {string} target */\nconst choose = (target) => {'}
\t${set};
};`;
    script = `${read}

${persist}`;
    switcher = `{#each ${each} as target (target)}
\t<button onclick={() => choose(target)} aria-pressed={target === ${active}}>{target}</button>
{/each}`;
    home = "resolve('/')";
  }

  const component = stores ? 'instance.T' : 'i18n.T';
  // A document renders blocks of its own, which a browser moves out of a `<p>`.
  const rendered = formats.map(({ key, extension }) => (extension.document ? `<${component} key="${key}" />` : `<p><${component} key="${key}" /></p>`));

  return `<script${ts ? ' lang="ts"' : ''}>
${tab(imports.join('\n'))}

${tab(script)}
</script>

<h1>{${t}('common.greeting', { name: 'World' })}</h1>
${docs ? `\n${rendered.join('\n')}\n` : ''}
<nav>
${tab(switcher)}
</nav>

${routing === 'translated' ? `${UNRESOLVED}\n` : ''}<p><a href={${home}}>{${t}('common.nav.home')}</a></p>
`;
};

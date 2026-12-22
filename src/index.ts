import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';

import {
  color,
  defineDemoPage,
  fileExists,
  isVersionUnsupportedBelow,
  libSubpathImports,
  loadFile,
  parse,
  transforms,
  type TransformFn,
} from '@sveltejs/sv-utils';
import { defineAddon } from 'sv';

import { UNPARSED, exportedNames, importNamed } from './ast.js';
import { readKitConfig, type Known } from './config.js';
import { prefixDemoLink } from './demo.js';
import { demoLoad, demoPage, i18nModule, json, localeModule, messages, paramsModule, typegenOptions } from './generate.js';
import { hooksServer, hooksUniversal } from './hooks.js';
import { newLayout, rootLayout } from './layout.js';
import { layoutLoad } from './load.js';
import { options, readOptions } from './options.js';
import { OTHER_I18N, OURS, range } from './packages.js';
import { addMatcher } from './params.js';

type Language = 'ts' | 'js';

const DOCS = 'https://sveltekit-i18n.github.io';
const UPGRADE = 'https://github.com/sveltekit-i18n/lib/blob/master/docs/TROUBLESHOOTING.md#upgrading-from-v2';
const EXAMPLE = 'https://github.com/sveltekit-i18n/lib/tree/master/examples/locale-router-advanced';
const TRANSLATED_DOCS = 'https://github.com/sveltekit-i18n/base/blob/master/docs/README.md#translated-pathnames';
/** `sveltekit-i18n`'s own section, which imports from it and defers the redirect and `hreflang` to the core's. */
const CURLY_TRANSLATED_DOCS = 'https://github.com/sveltekit-i18n/lib/blob/master/docs/README.md#translated-pathnames';
const TRANSLATED_EXAMPLE = 'https://github.com/sveltekit-i18n/lib/tree/master/examples/translated-paths';

/**
 * What `run()` decided, for `nextSteps`, which only sees the options. Reset at
 * every run: `sv/testing` runs the add-on several times in one process.
 */
const report = {
  /** Every file left alone, and why. */
  notes: [] as string[],
  /** The `$lib/i18n` module, under the extension it has. */
  i18n: '',
  /** The `handle` stub that fills `event.locals.lang`, once it is written. */
  stub: '',
  /** The TypeScript modules of the `locale` matcher, which Kit's build imports with Node itself. */
  stripped: [] as string[],
  /** The project's own `$lib/locale`, kept for `routing: prefix`. */
  locale: '',
  /** The server hooks, once the add-on can tell where Kit reads them. */
  hooks: '',
  /** The routes directory. */
  routes: '',
  /** The directory `#lib` maps to. */
  lib: '',
};

const extensionOf = (path: string): Language => (path.endsWith('.ts') ? 'ts' : 'js');

/** The file at `base` under the extension that exists, the project's language first; the project's language when neither does. */
const existing = (cwd: string, base: string, language: Language): string => {
  const other = language === 'ts' ? 'js' : 'ts';
  return [language, other].map((extension) => `${base}.${extension}`).find((path) => fileExists(cwd, path)) ?? `${base}.${language}`;
};

/** The file Kit's `resolve_entry` finds at `entry`, relative to the project, `undefined` when there is none. */
const resolveEntry = (cwd: string, entry: string, extensions: string[]): string | undefined => {
  const full = join(cwd, entry);
  if (existsSync(full)) {
    if (statSync(full).isFile()) return entry;
    const index = `${entry}/index`;
    if (extensions.some((extension) => existsSync(join(cwd, `${index}${extension}`)))) return resolveEntry(cwd, index, extensions);
  }
  const dir = posix.dirname(entry);
  const name = posix.basename(entry);
  try {
    const found = readdirSync(join(cwd, dir)).find((file) => (
      (file === name || extensions.some((extension) => file === `${name}${extension}`)) && statSync(join(cwd, dir, file)).isFile()
    ));
    return found && posix.join(dir, found);
  } catch {
    return undefined;
  }
};

/**
 * The module Kit reads at `path`, as it resolves the hooks and `params`:
 * `path` itself, the `index` of a directory `path`, else `path` under the
 * first of Kit's module extensions that exists. When none does, `path` if it
 * names an extension of its own, else `path` under the project's language.
 */
const kitModule = (cwd: string, path: string, extensions: string[], language: Language): string => {
  const found = resolveEntry(cwd, path, extensions);
  if (found) return found;
  if (extensions.some((extension) => path.endsWith(extension))) return path;
  const preferred = `.${language}`;
  return `${path}${extensions.includes(preferred) || !extensions[0] ? preferred : extensions[0]}`;
};

/** Why the add-on wrote nothing where Kit reads a file from, whose path hangs on `option`. */
const unread = (option: string, todo: string): string => `The add-on cannot read \`${option}\` of Kit's options without running the config, so it cannot tell which file Kit reads and wrote nothing there. ${todo}`;

/** A required parameter named after a locale, or matched by a matcher that is. */
const LOCALE_PARAM = /^\[(?:(?:lang|language|locale)(?:=[\w-]+)?|[\w-]+=(?:lang|language|locale))\]$/;

/** The directories of `dir`, none when it does not exist. */
const directories = (cwd: string, dir: string): string[] => {
  try {
    return readdirSync(join(cwd, dir), { withFileTypes: true }).filter((entry) => entry.isDirectory()).map(({ name }) => name);
  } catch {
    return [];
  }
};

/**
 * The top-level routes the catch-all of `pathnames` takes from the app: one
 * named after a prefixed locale, as the catch-all spells it and Kit matches
 * it, case and all, an optional parameter, such as a `[[lang]]` tree, and a
 * required one that reads as a locale, such as `[lang=locale]`, each under a
 * top-level group too.
 */
const takenRoutes = (cwd: string, routes: string, locales: string[]): string[] => {
  const prefixes = new Set(locales.slice(1));
  return directories(cwd, routes)
    .flatMap((name) => (/^\(.*\)$/.test(name) ? directories(cwd, `${routes}/${name}`).map((inner) => `${name}/${inner}`) : [name]))
    .filter((route) => {
      const segment = route.split('/').at(-1) ?? '';
      return prefixes.has(segment) || /^\[\[(?!\.\.\.)/.test(segment) || LOCALE_PARAM.test(segment);
    })
    .map((route) => `${routes}/${route}`);
};

/** The language of a component's `<script>`, which an existing one states whatever the project's language. */
const scriptLanguage = (content: string, fallback: Language): Language => {
  try {
    const lang = parse.svelte(content).ast.instance?.attributes.find((attribute) => attribute.type === 'Attribute' && attribute.name === 'lang');
    if (!lang || lang.type !== 'Attribute') return fallback;
    const value = Array.isArray(lang.value) ? lang.value.map((part) => ('data' in part ? part.data : '')).join('') : '';
    return value === 'ts' ? 'ts' : 'js';
  } catch {
    // The transform reports a component that does not parse.
    return fallback;
  }
};

/** Records why `path` was left alone. */
const skipper = (path: string) => (reason: string): void => {
  report.notes.push(`${color.path(path)} was left alone: ${reason}`);
};

/** A transform of sv-utils' own that takes no `onError`, made to skip a file that does not parse. */
const guarded = (path: string, transform: TransformFn): TransformFn => (content) => {
  try {
    return transform(content);
  } catch {
    skipper(path)(UNPARSED);
    return false;
  }
};

const CHECK_SCRIPT = 'check:i18n';
// Not `check`, which compares the artifact with the catalogues: git ignores the artifact, so a fresh clone has none.
const CHECK_COMMAND = 'sveltekit-i18n-typegen generate --strict';

/** Creates a file the project lacks; one it has already is kept as it is. */
const create = (text: () => string) => (content: string): string | false => (content.trim() ? false : text());

export default defineAddon({
  id: 'sveltekit-i18n',
  shortDescription: 'i18n with sveltekit-i18n',
  homepage: DOCS,
  options,

  setup: ({ isKit, dependencyVersion, unsupported }) => {
    if (!isKit) {
      unsupported('Requires SvelteKit');
      return;
    }
    const kit = dependencyVersion('@sveltejs/kit');
    if (kit && isVersionUnsupportedBelow(kit, '3')) unsupported('Requires SvelteKit 3 or newer');
  },

  run: ({ cwd, sv, options: input, cancel, isKit, language, file, dependencyVersion }) => {
    report.notes = [];
    report.i18n = '';
    report.stub = '';
    report.stripped = [];
    report.locale = '';
    report.hooks = '';
    report.routes = '';
    report.lib = '';

    // Every check that can cancel runs before the first write: `cancel()`
    // undoes nothing `sv.file()` wrote.
    if (!isKit) return cancel('sveltekit-i18n needs SvelteKit.');
    const kit = dependencyVersion('@sveltejs/kit');
    if (kit && isVersionUnsupportedBelow(kit, '3')) return cancel('sveltekit-i18n\'s add-on needs SvelteKit 3 or newer.');

    const settings = readOptions(input);
    if (typeof settings === 'string') return cancel(settings);
    const { locales, format, routing, extensions, typegen, demo } = settings;

    for (const name of OURS) {
      const version = dependencyVersion(name);
      if (version === undefined) continue;
      const old = isVersionUnsupportedBelow(version, '3') ? ` To move it from v2, see ${UPGRADE}` : '';
      return cancel(`The project depends on \`${name}\` already. The add-on sets sveltekit-i18n up for the first time; it does not migrate between formats or versions.${old}`);
    }

    const { options, base, src, files, moduleExtensions, lib: libDirectory } = readKitConfig(cwd);
    if (!options) {
      return cancel('Kit\'s options could not be read from the Vite config: they must be one object literal passed to a single `sveltekit()` call. Without them the add-on cannot tell where `files.routes` puts the routes, where the layouts it wires go.');
    }
    if (!files.routes.known) {
      return cancel('`files.routes` of Kit\'s options (or `files.src`, which it defaults under) is not a path the add-on can read without running the config, and the layouts it wires go there. It must be a string literal that nothing after it, a spread or a computed key, at its level or above, can override.');
    }
    const routes = files.routes.value;
    report.routes = routes;
    if (!libDirectory.known) {
      return cancel('The add-on cannot tell which directory `#lib` maps to, and every module it wires imports `#lib/i18n.js` from there: `#lib/*` in the `imports` of `package.json` is not a plain `./<dir>/*`, or it is absent and `files.src` of Kit\'s options, under which the add-on maps it, is not a string literal. State `"#lib/*": "./<dir>/*"`.');
    }
    const lib = libDirectory.value;
    report.lib = lib;
    /** The module Kit reads at `path`, `undefined` when the add-on cannot tell which. */
    const moduleAt = (path: Known<string>): string | undefined => (
      path.known && moduleExtensions.known ? kitModule(cwd, path.value, moduleExtensions.value, language) : undefined
    );
    /** The option that keeps the add-on from telling which module `option` names. */
    const unknownOf = (option: keyof typeof files, name: string): string => (files[option].known ? 'moduleExtensions' : `files.${name}`);
    if (!base.known && routing === 'prefix') {
      return cancel('`routing: prefix` needs `kit.paths.base` as a string literal: the locale helpers strip it from every path, and they run where `$app/paths` does not exist. Set the base as a literal, or pick another routing.');
    }
    if (!base.known && routing === 'translated') {
      return cancel('`routing: translated` needs `kit.paths.base` as a string literal: the core matches the pathnames without it, so `basePath` must name it. Set the base as a literal, or pick another routing.');
    }
    const basePath = base.known && base.value ? base.value : undefined;

    const i18nPath = existing(cwd, `${lib}/i18n`, language);
    const i18nContent = loadFile(cwd, i18nPath);
    if (i18nContent.trim() && !i18nContent.includes('defineI18n')) {
      return cancel(`\`${i18nPath}\` exists already and does not call \`defineI18n\`. Move it out of the way, or wire it as ${DOCS} shows.`);
    }
    // What the universal hooks, the redirect and the demo page import from it.
    const i18nNeeded = routing === 'translated'
      ? ['reroute', 'delocalize', 'localizePath', ...(demo ? ['localizeHref'] : []), ...(basePath ? ['config'] : [])]
      : routing === 'prefix' && demo ? ['localizeHref'] : [];
    if (i18nNeeded.length && i18nContent.trim()) {
      let names: string[] | undefined;
      try {
        names = exportedNames(parse.script(i18nContent).ast);
      } catch {
        return cancel(`\`${i18nPath}\` exists already and does not parse. Move it out of the way for \`routing: ${routing}\`.`);
      }
      const missing = names && i18nNeeded.filter((name) => !names.includes(name));
      if (missing?.length) {
        const remedy = routing === 'translated'
          ? `pass \`pathnames\` to \`defineI18n\` as ${format.id === 'curly' ? CURLY_TRANSLATED_DOCS : TRANSLATED_DOCS} shows`
          : 'export it from what `defineI18n` returns';
        return cancel(`\`${i18nPath}\` exists already and does not export ${missing.map((name) => `\`${name}\``).join(', ')}. Move it out of the way for \`routing: ${routing}\`, or ${remedy}.`);
      }
    }

    const localePath = existing(cwd, `${lib}/locale`, language);
    if (routing === 'prefix') {
      const content = loadFile(cwd, localePath);
      if (content.trim()) {
        // What `#lib/i18n`, the `locale` matcher and the demo page import from it.
        const needed = ['localeOf', 'isPrefixed', ...(demo ? ['LOCALES', 'pathOf', 'routeOf'] : [])];
        let names: string[] | undefined;
        try {
          names = exportedNames(parse.script(content).ast);
        } catch {
          return cancel(`\`${localePath}\` exists already and does not parse. Move it out of the way for \`routing: prefix\`.`);
        }
        const missing = names && needed.filter((name) => !names.includes(name));
        if (missing?.length) {
          return cancel(`\`${localePath}\` exists already and does not export ${missing.map((name) => `\`${name}\``).join(', ')}. Move it out of the way for \`routing: prefix\`.`);
        }
        report.locale = localePath;
      }
    }

    report.i18n = i18nPath;
    for (const name of OTHER_I18N) {
      if (dependencyVersion(name) !== undefined) {
        report.notes.push(`The project depends on ${color.addon(name)} too. Two i18n libraries translate the same app twice: remove the one you leave.`);
      }
    }
    if (routing === 'translated') {
      for (const route of takenRoutes(cwd, routes, locales)) {
        report.notes.push(`${color.route(route)} takes pathnames the catch-all of \`pathnames\` in ${color.path(i18nPath)} gives every other page: move its pages to the routes they translate, with no locale or \`[lang]\` segment.`);
      }
    }
    if (!base.known) {
      report.notes.push(`${color.path('kit.paths.base')} is not a string literal, so ${color.path(i18nPath)} has no \`basePath\`. Set it to the same value once a loader names \`routes\`.`);
    }

    // The translations, the i18n module and the locale helpers.
    for (const locale of locales) {
      sv.file(`${lib}/translations/${locale}/common.json`, create(() => json(messages(settings, locale))));
    }
    sv.file(i18nPath, create(() => i18nModule(settings, extensionOf(i18nPath), basePath)));

    if (routing === 'prefix') {
      sv.file(localePath, create(() => localeModule(locales, extensionOf(localePath), basePath)));
      const paramsPath = moduleAt(files.params);
      const from = `#lib/locale.${extensionOf(localePath)}`;
      report.stripped = [...(paramsPath ? [paramsPath] : []), localePath].filter((path) => path.endsWith('.ts'));
      if (paramsPath) {
        sv.file(paramsPath, (content) => (content.trim() ? addMatcher({ from, skip: skipper(paramsPath) })(content) : paramsModule(from)));
      } else {
        report.notes.push(unread(unknownOf('params', 'params'), `Add the \`locale\` matcher to the \`defineParams()\` of the module it names: \`locale: (param) => (isPrefixed(param) ? param : undefined)\`, with \`isPrefixed\` from \`${from}\`.`));
      }
    }

    // `#lib`, which every generated import goes through.
    sv.file(file.package, transforms.json<{ imports?: Record<string, string> }>(({ data }) => {
      const imports = data.imports ?? {};
      const missing = Object.entries(libSubpathImports(lib)).filter(([key]) => !(key in imports));
      if (!missing.length) return false;
      data.imports = { ...imports, ...Object.fromEntries(missing) };
    }));

    // The wiring: `handle`, both layout loads and `use()`.
    const hooksPath = moduleAt(files.hooksServer);
    const redirect = (reason: string): string => `${reason} Run the redirect of *One page, one pathname per locale* before it, or the pathname the catch-all gave a translated page answers 404: ${color.website(TRANSLATED_DOCS)}`;
    if (hooksPath) {
      report.hooks = hooksPath;
      const skipHooks = skipper(hooksPath);
      sv.file(hooksPath, hooksServer({
        language: extensionOf(hooksPath),
        routing,
        basePath,
        skip: routing === 'translated' ? (reason) => skipHooks(redirect(reason)) : skipHooks,
        stub: (name) => { report.stub = name; },
      }));
    } else {
      const todo = 'Add the i18n `handle` from `#lib/i18n.js` to the module it names, after your own with `sequence()` from `@sveltejs/kit/hooks`.';
      report.notes.push(unread(unknownOf('hooksServer', 'hooks.server'), routing === 'translated' ? redirect(todo) : todo));
    }
    if (routing === 'translated') {
      const universalPath = moduleAt(files.hooksUniversal);
      if (universalPath) sv.file(universalPath, hooksUniversal({ skip: skipper(universalPath) }));
      else report.notes.push(unread(unknownOf('hooksUniversal', 'hooks.universal'), 'Add `export { reroute } from \'#lib/i18n.js\';` to the module it names, or no translated pathname reaches a route.'));
    }

    for (const server of [true, false]) {
      const path = existing(cwd, `${routes}/${server ? '+layout.server' : '+layout'}`, language);
      sv.file(path, layoutLoad({ language: extensionOf(path), server, skip: skipper(path) }));
    }

    const layoutPath = `${routes}/+layout.svelte`;
    sv.file(layoutPath, (content) => (
      content.trim()
        ? rootLayout({ language: scriptLanguage(content, language), skip: skipper(layoutPath) })(content)
        : newLayout(language)
    ));

    if (files.appTemplate.known) {
      const templatePath = files.appTemplate.value;
      sv.file(templatePath, transforms.html(({ ast, html }) => {
        const root = ast.nodes.find((node) => node.type === 'RegularElement' && node.name === 'html');
        if (root?.type !== 'RegularElement') {
          skipper(templatePath)('it has no `<html>` element. Put `lang="%lang%" dir="%dir%"` on it.');
          return false;
        }
        html.addAttribute(root, 'lang', '%lang%');
        html.addAttribute(root, 'dir', '%dir%');
      }, { onError: () => skipper(templatePath)(UNPARSED) }));
    } else {
      report.notes.push(unread('files.appTemplate', 'Put `lang="%lang%" dir="%dir%"` on the `<html>` of the template it names.'));
    }

    if (routing === 'custom' && !src.known) {
      report.notes.push('The add-on cannot read `files.src` of Kit\'s options without running the config, so it cannot tell where `app.d.ts` is and wrote nothing there. Add `lang?: string` to `App.Locals` in it.');
    }
    if (routing === 'custom' && src.known) {
      const path = posix.join(src.value, 'app.d.ts');
      sv.file(path, transforms.script(({ ast, comments, js }) => {
        const locals = js.kit.addGlobalAppInterface(ast, { name: 'Locals' });
        if (locals.body.body.some((property) => js.common.hasTypeProperty(property, { name: 'lang' }))) return false;
        comments.remove((comment) => comment.type === 'Line' && comment.value.trim() === 'interface Locals {}');
        locals.body.body.push(js.common.createTypeProperty('lang', 'string', true));
      }, { onError: () => skipper(path)(UNPARSED) }));
    }

    if (typegen) {
      sv.file(file.package, transforms.json<{ scripts?: Record<string, string> }>(({ data }) => {
        const scripts = data.scripts ?? {};
        const own = scripts[CHECK_SCRIPT];
        if (own === undefined) {
          data.scripts = { ...scripts, [CHECK_SCRIPT]: CHECK_COMMAND };
          return;
        }
        if (own !== CHECK_COMMAND) report.notes.push(`The project has a \`${CHECK_SCRIPT}\` script of its own, which was left alone. To check the translations, run \`npx ${CHECK_COMMAND}\`.`);
        return false;
      }));
    }
    if (typegen && !src.known) {
      report.notes.push(`The add-on cannot read \`files.src\` of Kit's options without running the config, so typegen's plugin is not in the Vite config: its artifact has to land under \`files.src\`, where the project's \`tsconfig.json\` includes it. Add \`typegen({ config: '${i18nPath}', ${typegenOptions(settings)}, outFile: '<files.src>/i18n-schema.d.ts' })\` from \`@sveltekit-i18n/typegen\` after \`sveltekit()\`, and that path to \`.gitignore\`.`);
    }
    if (typegen && src.known) {
      // typegen writes under `src` unless told otherwise, so the default layout keeps the call it always had.
      const schemaPath = posix.join(src.value, 'i18n-schema.d.ts');
      const outFile = src.value === 'src' ? '' : `, outFile: '${schemaPath}'`;
      const call = `typegen({ config: '${i18nPath}', ${typegenOptions(settings)}${outFile} })`;
      if (fileExists(cwd, file.viteConfig)) {
        sv.file(file.viteConfig, transforms.script(({ ast, content, js }) => {
          if (content.includes('typegen(')) return false;
          const plugin = importNamed(ast, js, 'typegen', '@sveltekit-i18n/typegen');
          js.vite.addPlugin(ast, { code: call.replace('typegen(', `${plugin}(`) });
        }, { onError: () => skipper(file.viteConfig)(UNPARSED) }));
      } else {
        report.notes.push(`The Vite config is not ${color.path(file.viteConfig)}, so typegen's plugin is not in it. Add \`${call}\` from \`@sveltekit-i18n/typegen\` after \`sveltekit()\`.`);
      }
      sv.file(file.gitignore, transforms.text(({ content, text }) => text.add(content, schemaPath, { comment: 'sveltekit-i18n: generated by @sveltekit-i18n/typegen' })));
    }

    if (demo) {
      const page = defineDemoPage('sveltekit-i18n', language, routes);
      const [linksPath, links] = page.links;
      // The prefixed locales reach the page through the optional segment.
      const route = routing === 'prefix' ? '/[[lang=locale]]/demo/sveltekit-i18n' : '/demo/sveltekit-i18n';
      sv.file(linksPath, guarded(linksPath, routing === 'prefix'
        ? (content) => {
          const linked = links(content);
          return linked && prefixDemoLink(scriptLanguage(linked, language), route)(linked);
        }
        : links));
      sv.file(page.layout[0], guarded(page.layout[0], page.layout[1]));
      const pagePath = `${routes}${route}/+page.svelte`;
      // The prefixed page reads its home link off its own load, so it is written only beside it.
      const load = routing === 'prefix'
        ? ['+page.js', '+page.ts', '+page.server.js', '+page.server.ts'].find((name) => fileExists(cwd, `${routes}${route}/${name}`))
        : undefined;
      if (load && !fileExists(cwd, pagePath)) skipper(pagePath)(`the route has a \`${load}\` of its own, which the demo page does not read its home link from.`);
      else sv.file(pagePath, create(() => demoPage(settings, language)));
      if (routing === 'prefix' && !load) sv.file(`${routes}${route}/+page.${language}`, create(() => demoLoad(language)));
    }

    // Last: a project that depends on the core is one a later run refuses.
    for (const name of format.packages) sv.dependency(name, range(name));
    for (const extension of extensions) sv.dependency(extension.package, range(extension.package));
    if (typegen) sv.devDependency('@sveltekit-i18n/typegen', range('@sveltekit-i18n/typegen'));
  },

  nextSteps: ({ options: input }) => {
    const settings = readOptions(input);
    if (typeof settings === 'string') return [];
    const { format, routing } = settings;

    const steps = [
      `Add your messages under ${color.path(`${report.lib}/translations/<locale>/`)}, and a loader for each new namespace in ${color.path(report.i18n)}.`,
      `Docs: ${color.website(DOCS)}`,
      format.id === 'curly'
        ? `Never install ${color.addon('@sveltekit-i18n/base')} or a parser beside ${color.addon('sveltekit-i18n')}: the app would carry two copies of the core.`
        : `Never install ${color.addon('sveltekit-i18n')} beside ${color.addon('@sveltekit-i18n/base')}: the app would carry two copies of the core.`,
    ];

    if (routing === 'prefix') {
      steps.push(
        `Move your routes under ${color.route(`${report.routes}/[[lang=locale]]/`)}, so each page answers in every locale, and link to a page in a locale with \`localizeHref(pathOf(path, locale), locale)\`: \`pathOf\` from ${color.path('#lib/locale')}, \`localizeHref\` from ${color.path('#lib/i18n')}. It carries the base path, so the link takes no \`resolve()\`, which reads a path with a leading slash as a route ID, \`[slug]\` and \`(group)\` included. eslint-plugin-svelte's \`no-navigation-without-resolve\` asks for one, so disable it on the link's line${settings.demo ? ', as the demo does' : ''}.`,
        `A prerendered site lists every locale's pages in \`prerender.entries\`, built from \`LOCALES\`: ${color.website(EXAMPLE)}`,
      );
      if (report.locale) {
        steps.push(`${color.path(report.locale)} is your own: its \`localeOf\` must read the first segment decoded, as the \`locale\` matcher receives it, and its \`routeOf\` must drop that segment however it is spelled (\`/c%73\` too) and keep one leading slash, or a link on \`//host/x\` leaves the site.`);
      }
      if (report.stripped.length) {
        steps.push(`On Node, build on 22.18 or newer (23.6 on Node 23): Kit's build imports ${report.stripped.map((path) => color.path(path)).join(' and ')} with the runtime itself, and Node strips types from those versions on.`);
      }
    }
    if (routing === 'translated') {
      steps.push(
        `Give each page its pathname per locale in \`pathnames\` of ${color.path(report.i18n)}: one route tree serves them all, with no \`[lang]\` segment.`,
        `Link to a page in a locale with \`localizeHref(path, locale)\` from ${color.path('#lib/i18n')}: it carries the base path, so the link takes no \`resolve()\`, which throws on a pathname that looks like a URL scheme. eslint-plugin-svelte's \`no-navigation-without-resolve\` asks for one, so disable it on the link's line${settings.demo ? ', as the demo does' : ''}.`,
      );
      if (settings.locales.length > 1) {
        steps.push(`List the translated pathnames of the prerendered pages no link reaches in \`prerender.entries\`: \`/${settings.locales[1]}\` for a prerendered home page. \`hreflang\` alternates: ${color.website(TRANSLATED_DOCS)}`);
      }
      steps.push(`An app with translated pathnames: ${color.website(TRANSLATED_EXAMPLE)}`);
    }
    if (routing === 'custom') {
      const hooks = report.hooks ? color.path(report.hooks) : 'the module `files.hooks.server` names';
      steps.push(report.stub
        ? `Fill \`event.locals.lang\` in the \`${report.stub}\` stub in ${hooks}, and keep the demo switcher's choice where it reads it.`
        : `Add a \`handle\` that fills \`event.locals.lang\` to ${hooks}, run before the i18n one, and keep the demo switcher's choice where it reads it.`);
    }

    return [...steps, ...report.notes];
  },
});

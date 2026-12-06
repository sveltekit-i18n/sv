import path from 'node:path';

import { Walker, fileExists, loadFile, parse, type AstTypes } from '@sveltejs/sv-utils';

/**
 * An option as the add-on can use it: `value` when the config states a
 * literal or leaves the option to Kit's default, `known: false` when it states
 * anything the add-on cannot read without running the config.
 */
export type Known<T> = { known: true; value: T } | { known: false };

/** `kit.paths.base`, `''` when the config states none. */
export type Base = Known<string>;

/**
 * The paths Kit reads the modules and the template from, relative to the
 * project, with Kit's defaults filled in from `files.src` as Kit fills them,
 * and the extensions it resolves a module path with.
 */
export type KitConfig = {
  /** Whether Kit's options are one object literal of `sveltekit()`, or absent. */
  options: boolean;
  base: Base;
  /** `files.src`, which the other paths default under. */
  src: Known<string>;
  files: {
    hooksServer: Known<string>;
    hooksUniversal: Known<string>;
    params: Known<string>;
    routes: Known<string>;
    appTemplate: Known<string>;
  };
  moduleExtensions: Known<string[]>;
  /**
   * The directory `#lib` maps to: where `#lib/*` of the `imports` of
   * `package.json` points, else `lib` under `files.src`, where the add-on maps it.
   */
  lib: Known<string>;
};

type ObjectNode = AstTypes.ObjectExpression;

const UNKNOWN = { known: false } as const;
const known = <T>(value: T): Known<T> => ({ known: true, value });

/** The options of a config that states none. */
const EMPTY: ObjectNode = { type: 'ObjectExpression', properties: [] };

const keyName = (property: ObjectNode['properties'][number]): string | undefined => {
  if (property.type !== 'Property' || property.computed) return undefined;
  const { key } = property;
  return key.type === 'Identifier' ? key.name : key.type === 'Literal' && typeof key.value === 'string' ? key.value : undefined;
};

const literal = (node: AstTypes.Node): string | undefined => {
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && !node.expressions.length) return node.quasis[0]?.value.cooked ?? undefined;
  return undefined;
};

/** `as` and `satisfies`, which leave the value they wrap as it is. */
const unwrap = (node: AstTypes.Node): AstTypes.Node => {
  let inner = node;
  while (inner.type === 'TSAsExpression' || inner.type === 'TSSatisfiesExpression') inner = inner.expression;
  return inner;
};

/**
 * Reads `option` off `object` as JavaScript resolves it, the last property
 * winning: `undefined` when it is absent, `null` when a spread or a computed
 * key after the last one may override it.
 */
const option = (object: ObjectNode, name: string): AstTypes.Node | null | undefined => {
  const { properties } = object;
  for (let index = properties.length - 1; index >= 0; index--) {
    const property = properties[index];
    if (property.type === 'SpreadElement' || property.computed) return null;
    if (keyName(property) === name) return property.type === 'Property' ? unwrap(property.value) : null;
  }
  return undefined;
};

/** The object `name` holds, `EMPTY` when it is absent, `undefined` when it is unknown. */
const objectOption = (object: ObjectNode | undefined, name: string): ObjectNode | undefined => {
  if (!object) return undefined;
  const value = option(object, name);
  if (value === undefined) return EMPTY;
  return value?.type === 'ObjectExpression' ? value : undefined;
};

const stringOption = (object: ObjectNode | undefined, name: string, fallback: Known<string>): Known<string> => {
  if (!object) return UNKNOWN;
  const value = option(object, name);
  if (value === undefined) return fallback;
  const text = value === null ? undefined : literal(value);
  return text === undefined ? UNKNOWN : known(text);
};

const listOption = (object: ObjectNode | undefined, name: string, fallback: string[]): Known<string[]> => {
  if (!object) return UNKNOWN;
  const value = option(object, name);
  if (value === undefined) return known(fallback);
  if (value?.type !== 'ArrayExpression') return UNKNOWN;
  const items = value.elements.map((element) => (element && element.type !== 'SpreadElement' ? literal(element) : undefined));
  return items.every((item) => item !== undefined) ? known(items) : UNKNOWN;
};

/** Vite's own order: it loads the first of these that exists. */
const VITE_CONFIGS = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.cjs', 'vite.config.mts', 'vite.config.cts'];

/**
 * The options of the one `sveltekit()` call of the Vite config, imported by
 * name or through a namespace; `undefined` when there is not exactly one, or
 * it takes its options from anything but an object literal.
 */
const viteOptions = (cwd: string): ObjectNode | undefined => {
  const file = VITE_CONFIGS.find((name) => fileExists(cwd, name));
  if (!file) return EMPTY;
  const { ast } = parse.script(loadFile(cwd, file));

  const named = new Set<string>();
  const namespaces = new Set<string>();
  for (const node of ast.body) {
    if (node.type !== 'ImportDeclaration' || node.source.value !== '@sveltejs/kit/vite') continue;
    for (const specifier of node.specifiers) {
      if (specifier.type === 'ImportNamespaceSpecifier') namespaces.add(specifier.local.name);
      if (specifier.type === 'ImportSpecifier' && specifier.imported.type === 'Identifier' && specifier.imported.name === 'sveltekit') {
        named.add(specifier.local.name);
      }
    }
  }

  const isKit = (node: AstTypes.Node | null): node is AstTypes.CallExpression => {
    if (node?.type !== 'CallExpression') return false;
    const { callee } = node;
    return (callee.type === 'Identifier' && named.has(callee.name))
      || (callee.type === 'MemberExpression' && !callee.computed && callee.object.type === 'Identifier' && namespaces.has(callee.object.name)
        && callee.property.type === 'Identifier' && callee.property.name === 'sveltekit');
  };
  const calls: AstTypes.CallExpression[] = [];
  Walker.walk<AstTypes.Node, null>(ast, null, {
    _(node, { next }) {
      if (isKit(node)) calls.push(node);
      next();
    },
  });
  if (calls.length !== 1) return undefined;
  const [options] = calls[0].arguments;
  if (!options) return EMPTY;
  const value = unwrap(options);
  return value.type === 'ObjectExpression' ? value : undefined;
};

/** Kit's options; Kit 3 takes them in `sveltekit()` alone and refuses a `svelte.config.js`. */
const kitOptions = (cwd: string): ObjectNode | undefined => {
  try {
    return viteOptions(cwd);
  } catch {
    return undefined;
  }
};

/** `value` relative to the project, as Kit resolves it against the root. */
const relative = (cwd: string, value: Known<string>): Known<string> => (
  value.known ? known(path.relative(cwd, path.resolve(cwd, value.value)).split(path.sep).join('/')) : value
);

/** The directory a `./<dir>/*` target names, the one shape the add-on reads. */
const LIB_TARGET = /^\.\/([^*]+)\/\*$/;

/**
 * A directory Node resolves a target to as it is spelled: no segment it refuses
 * past the leading `.`, and no `%`, which it would decode.
 */
const plainDirectory = (directory: string): boolean => !directory.includes('%')
  && directory.split(/[/\\]/).every((segment) => !/^(?:|\.|\.\.|node_modules)$/i.test(segment));

const libDirectory = (cwd: string, fallback: Known<string>): Known<string> => {
  let imports: unknown;
  try {
    imports = (JSON.parse(loadFile(cwd, 'package.json') || '{}') as { imports?: unknown }).imports;
  } catch {
    return UNKNOWN;
  }
  if (imports === undefined) return fallback;
  if (typeof imports !== 'object' || imports === null || Array.isArray(imports)) return UNKNOWN;
  if (!Object.hasOwn(imports, '#lib/*')) return fallback;
  const target = (imports as Record<string, unknown>)['#lib/*'];
  const match = typeof target === 'string' ? LIB_TARGET.exec(target) : null;
  return match && plainDirectory(match[1]) ? known(match[1]) : UNKNOWN;
};

export const readKitConfig = (cwd: string): KitConfig => {
  const kit = kitOptions(cwd);

  const paths = objectOption(kit, 'paths');
  const files = objectOption(kit, 'files');
  const hooks = objectOption(files, 'hooks');
  const src = stringOption(files, 'src', known('src'));
  const under = (name: string): Known<string> => (src.known ? known(path.posix.join(src.value, name)) : UNKNOWN);

  return {
    options: kit !== undefined,
    base: stringOption(paths, 'base', known('')),
    src: relative(cwd, src),
    files: {
      hooksServer: relative(cwd, stringOption(hooks, 'server', under('hooks.server'))),
      hooksUniversal: relative(cwd, stringOption(hooks, 'universal', under('hooks'))),
      params: relative(cwd, stringOption(files, 'params', under('params'))),
      routes: relative(cwd, stringOption(files, 'routes', under('routes'))),
      appTemplate: relative(cwd, stringOption(files, 'appTemplate', under('app.html'))),
    },
    moduleExtensions: listOption(kit, 'moduleExtensions', ['.js', '.ts']),
    lib: relative(cwd, libDirectory(cwd, under('lib'))),
  };
};

import { devDependencies } from '../package.json';

type Installed = keyof typeof devDependencies & (`@sveltekit-i18n/${string}` | 'sveltekit-i18n');

/**
 * The range a project gets: the add-on's own devDependency on the package,
 * the version its suite ran against. The family's release plan moves those to
 * the latest release before each publish.
 */
export const range = (name: Installed): string => devDependencies[name];

export type FormatId = 'curly' | 'icu' | 'mf2' | 'i18next' | 'fluent';

export type Format = {
  id: FormatId;
  label: string;
  /** What the project depends on. Never `sveltekit-i18n` beside base. */
  packages: Installed[];
  /** Where `defineI18n` comes from. */
  kit: string;
  /** Where the `Config` type comes from, and, for a parser package, the factory. */
  from: string;
  /** Whether the config states `parser`; `sveltekit-i18n` fills the slot itself. */
  parser: boolean;
  /** Whether `from` ships `extractSelectorsFactory`, which typegen checks the plural branches through. */
  selectors: boolean;
  /** The greeting, in the format's syntax, with `name` as its parameter. */
  greeting: (text: string) => string;
};

export const FORMATS: Format[] = [
  {
    id: 'curly',
    label: 'Curly Message Format (sveltekit-i18n)',
    packages: ['sveltekit-i18n'],
    kit: 'sveltekit-i18n/kit',
    from: 'sveltekit-i18n',
    parser: false,
    selectors: true,
    greeting: (text) => `${text}, {{name}}!`,
  },
  {
    id: 'icu',
    label: 'ICU MessageFormat',
    packages: ['@sveltekit-i18n/base', '@sveltekit-i18n/parser-icu'],
    kit: '@sveltekit-i18n/base/kit',
    from: '@sveltekit-i18n/parser-icu',
    parser: true,
    selectors: true,
    greeting: (text) => `${text}, {name}!`,
  },
  {
    id: 'mf2',
    label: 'Unicode MessageFormat 2',
    packages: ['@sveltekit-i18n/base', '@sveltekit-i18n/parser-mf2'],
    kit: '@sveltekit-i18n/base/kit',
    from: '@sveltekit-i18n/parser-mf2',
    parser: true,
    selectors: true,
    greeting: (text) => `${text}, {$name}!`,
  },
  {
    id: 'i18next',
    label: 'i18next',
    packages: ['@sveltekit-i18n/base', '@sveltekit-i18n/parser-i18next'],
    kit: '@sveltekit-i18n/base/kit',
    from: '@sveltekit-i18n/parser-i18next',
    parser: true,
    selectors: false,
    greeting: (text) => `${text}, {{name}}!`,
  },
  {
    id: 'fluent',
    label: 'Fluent',
    packages: ['@sveltekit-i18n/base', '@sveltekit-i18n/parser-fluent'],
    kit: '@sveltekit-i18n/base/kit',
    from: '@sveltekit-i18n/parser-fluent',
    parser: true,
    selectors: true,
    greeting: (text) => `${text}, { $name }!`,
  },
];

export type ExtensionId = 'typed-access' | 'html' | 'markdown' | 'slate' | 'portable-text' | 'prosemirror' | 'contentful' | 'stores';

/** The link the demo's document points to, and the text it carries. */
type Link = { text: string; href: string };

/** A format of `T`, as the demo shows it: its name, and how it writes the demo's link. */
type Demo<Written> = { name: string; of: (link: Link) => Written };

export type Extension = {
  id: ExtensionId;
  label: string;
  package: Installed;
  /** The local name of the default import. */
  importName: string;
  /** What goes into `extensions: [ … ]`: the formats of `T` are factories of their options. */
  expression: string;
  /** A format of strings: the demo's message, a link in the markup it renders. */
  markup?: Demo<string>;
  /**
   * A structured format: the demo's document, holding the link. Each text
   * leaf is one message, which the parser reads, and Fluent trims a message's
   * outer spaces, so the link's text is the one leaf.
   */
  document?: Demo<unknown>;
  /** What the prompt shows beside the label. */
  hint?: string;
};

/**
 * In the order the pipe needs them: `stores` last, as its output is no
 * instance, and the formats of `T` after `typed-access`, so they augment that
 * output. `html` and `markdown` render strings: together, `markdown` takes
 * only the keys its `match` names. The structured formats each take the
 * documents of their own shape without one, so they stand anywhere.
 */
export const EXTENSIONS: Extension[] = [
  {
    id: 'typed-access',
    label: 'typed-access: t.home.title()',
    package: '@sveltekit-i18n/extension-typed-access',
    importName: 'typedAccess',
    expression: 'typedAccess',
  },
  {
    id: 'html',
    label: 'html: markup in messages, rendered by <T>',
    package: '@sveltekit-i18n/extension-html',
    importName: 'html',
    expression: 'html({ onReport })',
    markup: { name: 'HTML', of: ({ text, href }) => `<a href="${href}">${text}</a>` },
  },
  {
    id: 'markdown',
    label: 'markdown: Markdown in messages, rendered by <T>',
    package: '@sveltekit-i18n/extension-markdown',
    importName: 'markdown',
    expression: 'markdown({ onReport })',
    markup: { name: 'Markdown', of: ({ text, href }) => `[${text}](${href})` },
    hint: 'with html, for the keys under common.markdown',
  },
  {
    id: 'slate',
    label: 'slate: Slate documents (Strapi\'s Blocks), rendered by <T>',
    package: '@sveltekit-i18n/extension-slate',
    importName: 'slate',
    expression: 'slate({ onReport })',
    document: {
      name: 'Slate',
      of: ({ text, href }) => [
        { type: 'paragraph', children: [{ type: 'link', url: href, children: [{ type: 'text', text }] }] },
      ],
    },
  },
  {
    id: 'portable-text',
    label: 'portable-text: Portable Text documents (Sanity), rendered by <T>',
    package: '@sveltekit-i18n/extension-portable-text',
    importName: 'portableText',
    expression: 'portableText({ onReport })',
    document: {
      name: 'Portable Text',
      of: ({ text, href }) => [
        {
          _type: 'block',
          style: 'normal',
          markDefs: [{ _type: 'link', _key: 'docs', href }],
          children: [{ _type: 'span', text, marks: ['docs'] }],
        },
      ],
    },
  },
  {
    id: 'prosemirror',
    label: 'prosemirror: ProseMirror documents (Tiptap, Storyblok), rendered by <T>',
    package: '@sveltekit-i18n/extension-prosemirror',
    importName: 'prosemirror',
    expression: 'prosemirror({ onReport })',
    document: {
      name: 'ProseMirror',
      of: ({ text, href }) => ({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text, marks: [{ type: 'link', attrs: { href } }] }] }],
      }),
    },
  },
  {
    id: 'contentful',
    label: 'contentful: Contentful Rich Text documents, rendered by <T>',
    package: '@sveltekit-i18n/extension-contentful',
    importName: 'contentful',
    expression: 'contentful({ onReport })',
    document: {
      name: 'Contentful',
      of: ({ text, href }) => ({
        nodeType: 'document',
        data: {},
        content: [{
          nodeType: 'paragraph',
          data: {},
          content: [{
            nodeType: 'hyperlink',
            data: { uri: href },
            content: [{ nodeType: 'text', value: text, marks: [], data: {} }],
          }],
        }],
      }),
    },
  },
  {
    id: 'stores',
    label: 'stores: $t and the other stores',
    package: '@sveltekit-i18n/extension-stores',
    importName: 'stores',
    expression: 'stores',
  },
];

/** Libraries another i18n setup brings, which this one would run beside. */
export const OTHER_I18N = ['svelte-i18n', '@inlang/paraglide-js', 'typesafe-i18n'];

/** What a project set up already carries, in any version. */
export const OURS = ['sveltekit-i18n', '@sveltekit-i18n/base'];

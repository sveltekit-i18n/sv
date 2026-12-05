import { Walker, transforms, type AstTypes, type TransformFn } from '@sveltejs/sv-utils';

const NAME = 'sveltekit-i18n';

/**
 * Kit 3's `resolve()` reads a path with a leading slash as a route ID, and the
 * demo's route sits under the optional locale segment: the entry
 * `defineDemoPage` adds names a route that does not exist, so it is pointed
 * at the real one. `defineDemoPage` adds its entry again on a second run,
 * which then goes. Its link home names the route ID `/`, which
 * stops being one once the app moves its home page under the segment, so it
 * names the pathname instead, which the home page keeps.
 */
export const prefixDemoLink = (language: 'ts' | 'js', route: string): TransformFn => transforms.svelteScript({ language }, ({ ast, js }) => {
  const program = ast.instance.content;
  const list = program.body
    .flatMap((node) => (node.type === 'VariableDeclaration' ? node.declarations : []))
    .find(({ id }) => id.type === 'Identifier' && id.name === 'demos')?.init;
  if (list?.type !== 'ArrayExpression') return false;

  let changed = false;
  const generated = js.common.parseExpression(`({ name: '${NAME}', href: resolve('/demo/${NAME}') })`);
  const ours = js.common.parseExpression(`({ name: '${NAME}', href: resolve('${route}', {}) })`) as AstTypes.ObjectExpression;
  const index = list.elements.findIndex((element) => element && js.common.areNodesEqual(element, generated));
  if (index !== -1) {
    changed = true;
    if (list.elements.some((element) => element && js.common.areNodesEqual(element, ours))) list.elements.splice(index, 1);
    else list.elements.splice(index, 1, ours);
  }

  const root = js.common.parseExpression("resolve('/')");
  const pathname = (js.common.parseExpression("resolve('')") as AstTypes.CallExpression).arguments;
  Walker.walk<AstTypes.Node, null>(ast.fragment as unknown as AstTypes.Node, null, {
    _(node, { next }) {
      if (node.type === 'CallExpression' && js.common.areNodesEqual(node, root)) {
        node.arguments = pathname;
        changed = true;
        return;
      }
      next();
    },
  });

  return changed ? undefined : false;
});

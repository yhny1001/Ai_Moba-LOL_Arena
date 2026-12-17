import { readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const allowed = {
  protocol: ['zod'],
  'rift-sim': ['@arena/protocol'],
  'hero-catalog': ['@arena/protocol'],
  sandbox: ['@arena/protocol', '@arena/rift-sim'],
  'scrim-runner': ['@arena/protocol', '@arena/rift-sim', '@arena/sandbox', '@arena/hero-catalog'],
  voxkit: ['@arena/protocol', 'three'],
  server: ['@arena/protocol', '@arena/rift-sim', '@arena/hero-catalog', '@arena/sandbox', '@arena/scrim-runner', 'ws'],
  web: ['@arena/protocol', '@arena/voxkit', 'react', 'react-dom', 'three'],
};
const nodePackages = new Set(['server', 'sandbox', 'scrim-runner']);
const errors = [];

function* sourceFiles(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) yield* sourceFiles(path);
    else if (/\.[cm]?[jt]sx?$/.test(entry.name)) yield path;
  }
}

for (const [name, permitted] of Object.entries(allowed)) {
  const dir = resolve(root, ['server', 'web'].includes(name) ? 'apps/arena-' + name : 'packages/' + name);
  const manifest = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8'));
  for (const dep of Object.keys({ ...manifest.dependencies, ...manifest.optionalDependencies, ...manifest.peerDependencies })) {
    if (!permitted.includes(dep)) errors.push(manifest.name + ' cannot depend on ' + dep);
  }
  const src = resolve(dir, 'src');
  for (const path of sourceFiles(src)) {
    const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
    function fail(node, message) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      errors.push(relative(root, path) + ':' + (line + 1) + ' ' + message);
    }
    function checkImport(spec) {
      if (!ts.isStringLiteralLike(spec)) {
        if (!nodePackages.has(name)) fail(spec, 'Module specifier must be static');
        return;
      }
      const id = spec.text;
      if (id.startsWith('.')) {
        if (!resolve(dirname(path), id).startsWith(src + sep)) fail(spec, 'Relative import leaves package src');
      } else if (!(id.startsWith('node:') && nodePackages.has(name)) &&
                 !permitted.some(dep => id === dep || id.startsWith(dep + '/'))) {
        fail(spec, manifest.name + ' cannot import ' + id);
      }
    }
    function visit(node) {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier) checkImport(node.moduleSpecifier);
      if (ts.isExternalModuleReference(node)) checkImport(node.expression);
      if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) checkImport(node.argument.literal);
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require')) && node.arguments[0]) {
        checkImport(node.arguments[0]);
      }
      if (name === 'rift-sim' && ts.isIdentifier(node)) {
        if (['Date', 'performance', 'globalThis', 'process', 'window', 'document'].includes(node.text)) {
          fail(node, 'Host globals and clocks are unavailable in rift-sim');
        }
        if (node.text === 'Math') {
          const parent = node.parent;
          const member = ts.isPropertyAccessExpression(parent) ? parent.name.text
            : ts.isElementAccessExpression(parent) && ts.isStringLiteralLike(parent.argumentExpression)
              ? parent.argumentExpression.text : undefined;
          if (!member || member === 'random') fail(node, 'Use deterministic Math members or the seeded RNG');
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(file);
  }
}

if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
} else {
  console.log('Dependency boundaries verified for all eight workspaces.');
}

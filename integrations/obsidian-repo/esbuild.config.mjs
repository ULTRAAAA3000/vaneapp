import esbuild from 'esbuild';

const production = process.argv[2] === 'production';
const banner = '/* Vane for Obsidian. Source: https://github.com/ULTRAAAA3000/vane-obsidian */';

const context = await esbuild.context({
  banner: { js: banner },
  entryPoints: ['src/main.ts'],
  bundle: true,
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  format: 'cjs',
  target: 'es2018',
  logLevel: 'info',
  sourcemap: production ? false : 'inline',
  treeShaking: true,
  legalComments: 'none',
  outfile: 'main.js',
});

if (production) {
  await context.rebuild();
  process.exit(0);
} else {
  await context.watch();
}

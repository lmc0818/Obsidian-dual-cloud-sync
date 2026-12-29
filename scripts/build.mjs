import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { build } from 'esbuild';

const root = new URL('..', import.meta.url);
const license = (await readFile(new URL('LICENSE', root), 'utf8')).trimEnd();
const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));

await build({
  entryPoints: ['src/main.ts'],
  bundle: true,
  platform: 'browser',
  format: 'cjs',
  target: 'es2020',
  external: ['obsidian', 'electron'],
  banner: { js: '/*\n' + license + '\n*/' },
  outfile: 'main.js',
  logLevel: 'info',
});

const targetDir = new URL('dist/dual-cloud-sync/', root);
await mkdir(targetDir, { recursive: true });
await copyFile(new URL('main.js', root), new URL('main.js', targetDir));
await copyFile(new URL('styles.css', root), new URL('styles.css', targetDir));
await writeFile(new URL('manifest.json', targetDir), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log(`Built ${manifest.id} v${manifest.version} -> dist/dual-cloud-sync/`);

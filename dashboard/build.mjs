import { mkdir, copyFile } from 'node:fs/promises';

await mkdir('dist', { recursive: true });
for (const name of ['server', 'app', 'logic', 'charts', 'story']) await copyFile(`${name}.ts`, `dist/${name}.js`);
for (const name of ['index.html', 'style.css']) await copyFile(name, `dist/${name}`);

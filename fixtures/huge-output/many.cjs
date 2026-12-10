const { mkdirSync, writeFileSync } = require('node:fs');

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', '<p>huge-output</p>');
for (let i = 0; i < 300; i++) writeFileSync(`dist/f${i}.js`, `// ${i}`);

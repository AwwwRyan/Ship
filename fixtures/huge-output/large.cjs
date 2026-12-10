const { mkdirSync, writeFileSync } = require('node:fs');

mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.html', '<p>huge-output</p>');
writeFileSync('dist/big.js', Buffer.alloc(25 * 1024 * 1024, 0x20));

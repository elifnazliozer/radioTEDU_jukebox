// tsc emits the server to dist/src/server.js (rootDir is the package root so the generated
// Prisma client compiles too). Deployments that start `node dist/server.js` — the Windows
// service and the legacy PM2 config — keep working through this small entry file.
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const distDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
await writeFile(path.join(distDirectory, 'server.js'), "import './src/server.js';\n");

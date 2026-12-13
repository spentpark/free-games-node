/**
 * Normaliza las rutas del reporte LCOV que genera el reporter nativo de Node.
 *
 * En Windows el reporter escribe `SF:src\app.js`; SonarJS espera rutas
 * relativas con separador `/`. Este script también se usa en CI (Linux), donde
 * no cambia nada.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const reportPath = process.argv[2] ?? 'coverage/lcov.info';
const content = readFileSync(reportPath, 'utf8');
const normalized = content.replace(/^SF:(.+)$/gm, (_line, filePath) => {
  return `SF:${filePath.trim().replace(/\\/g, '/')}`;
});

writeFileSync(reportPath, normalized, 'utf8');
console.log(`LCOV normalizado: ${reportPath}`);

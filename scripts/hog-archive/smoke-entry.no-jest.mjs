/**
 * Copied next to an unpacked `wizard.js`, so it resolves files from the same
 * folder the Wizard does. It loads each file the bundle reads at run time and
 * exits 1 when one is missing.
 */
import { loadQuickJSWasm } from '@earendil-works/pi-codemode';
import { resizeImage } from '@earendil-works/pi-coding-agent';
import { scan } from '@posthog/warlock';
import { createJiti } from 'jiti';

const result = await scan('rm -rf / --no-preserve-root');
const rules = result.matched ? result.matches.map((match) => match.rule) : [];
if (!rules.includes('destructive_recursive_delete_high_risk')) {
  console.error(`warlock: expected a match, got ${JSON.stringify(result)}`);
  process.exit(1);
}
console.log(`warlock: matched ${rules.join(', ')}`);

const module = await loadQuickJSWasm();
console.log(
  `quickjs: compiled, ${WebAssembly.Module.exports(module).length} exports`,
);

const adapter = await createJiti(import.meta.url).import('pi-mcp-adapter');
if (typeof adapter.createMcpAdapter !== 'function') {
  console.error('pi-mcp-adapter: createMcpAdapter is missing');
  process.exit(1);
}
console.log('pi-mcp-adapter: loaded');

// resizeImage resolves null, not an error, when photon cannot read its WASM file.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsLN/DjP6NYJvYbACy3S9FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywIQMtF4QPhwwQAAAABJRU5ErkJggg==',
  'base64',
);
const resized = await resizeImage(png, 'image/png', {
  maxWidth: 16,
  maxHeight: 16,
});
if (resized?.width !== 16) {
  console.error(`photon: expected a 16px wide PNG, got ${resized?.width}`);
  process.exit(1);
}
console.log(`photon: resized 64x64 to ${resized.width}x${resized.height}`);

/**
 * Bundled next to the Wizard's bin.js in the hog archive, so it resolves files from the same folder the
 * Wizard does. It loads each file the bundle reads at run time and exits 1 when one is missing.
 */
import { loadQuickJSWasm } from '@earendil-works/pi-codemode';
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

const adapter = await createJiti(import.meta.url).import<{
  createMcpAdapter?: unknown;
}>('pi-mcp-adapter');
if (typeof adapter.createMcpAdapter !== 'function') {
  console.error('pi-mcp-adapter: createMcpAdapter is missing');
  process.exit(1);
}
console.log('pi-mcp-adapter: loaded');

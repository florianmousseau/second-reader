// The built file exports what the sources export.

const built = await import('../dist/second-reader.mjs');
const sources = await import('../src/index.js');
const missing = Object.keys(sources).filter((name) => !(name in built));
if (missing.length) {
	console.error(`missing from the bundle: ${missing.join(', ')}`);
	process.exit(1);
}
console.log(`${Object.keys(built).length} exports in the bundle`);

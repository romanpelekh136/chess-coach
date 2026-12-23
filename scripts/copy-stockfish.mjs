import fs from 'node:fs';
import path from 'node:path';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'public', 'stockfish');
const candidateDirs = [
  path.join(rootDir, 'node_modules', 'stockfish', 'bin'),
  path.join(rootDir, 'node_modules', 'stockfish', 'src'),
  path.join(rootDir, 'node_modules', 'stockfish'),
];

function findLiteSinglePair() {
  for (const dir of candidateDirs) {
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir);
    // Prefer lite-single (no SharedArrayBuffer / COOP-COEP needed, fast download)
    const jsMatches = files
      .filter((f) => f.endsWith('.js') && f.includes('lite-single'))
      .sort();
    for (const jsFile of jsMatches) {
      const base = jsFile.slice(0, -3);
      const wasmFile = `${base}.wasm`;
      if (files.includes(wasmFile)) {
        return { dir, jsFile, wasmFile };
      }
    }
    // Fallback to any single-threaded wasm build
    const singleMatches = files
      .filter((f) => f.endsWith('.js') && f.includes('single') && !f.includes('worker'))
      .sort();
    for (const jsFile of singleMatches) {
      const base = jsFile.slice(0, -3);
      const wasmFile = `${base}.wasm`;
      if (files.includes(wasmFile)) {
        return { dir, jsFile, wasmFile };
      }
    }
  }
  return null;
}

const found = findLiteSinglePair();
if (!found) {
  console.error('ERROR: Could not find Stockfish lite-single .js/.wasm pair in node_modules/stockfish.');
  for (const dir of candidateDirs) {
    if (fs.existsSync(dir)) {
      console.error(`Contents of ${dir}:`, fs.readdirSync(dir));
    }
  }
  process.exit(1);
}

fs.mkdirSync(outDir, { recursive: true });

// Remove stale files from prior engine versions
for (const entry of fs.readdirSync(outDir)) {
  if (entry !== found.jsFile && entry !== found.wasmFile && entry !== 'manifest.json') {
    fs.rmSync(path.join(outDir, entry), { force: true });
  }
}

fs.copyFileSync(path.join(found.dir, found.jsFile), path.join(outDir, found.jsFile));
fs.copyFileSync(path.join(found.dir, found.wasmFile), path.join(outDir, found.wasmFile));

const manifest = {
  workerUrl: `/stockfish/${found.jsFile}`,
  wasmUrl: `/stockfish/${found.wasmFile}`,
  engineFile: found.jsFile,
};
fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

const wasmBytes = fs.statSync(path.join(outDir, found.wasmFile)).size;
console.log(
  `Copied Stockfish WASM: ${found.jsFile} + ${found.wasmFile} (${(wasmBytes / (1024 * 1024)).toFixed(2)} MiB)`
);

// Token Radar v4 entry (Node 22, standard library only).
//
// Reads the sealed snapshot from /input/snapshot.json (or --input <file|dir>), scores every
// early protocol with model v4 (radar-4: uncertainty-adjusted odds x value - cost, with a
// manual identity audit in lib/audit.json, a CONDITIONAL tier, a champion/challenger
// benchmark and a threshold grid), writes the ranked board to /output/board.json, the
// dashboard data to /output/data.js, copies dashboard/ and screenshots/ to /output, and
// writes /output/dossier.json with the vendored make.fun library (vendor/makefun-board.ts,
// byte for byte the scorer's own copy).
//
// The model builds the pipeline twice inside one run and refuses to continue unless the two
// boards are identical; the board sha256 is printed in the dashboard's integrity strip.
//
// SCREENSHOT NOTE: screenshots/ holds 3 real JPEGs shot from THIS dashboard
// (views #radar, #evidence, #farm at 1440x900, quality 65 — q70 pushed the
// dossier over the 600 KB target, q65 keeps the text legible). Keep them in
// sync with the dashboard: re-shoot after any dashboard change, then re-run
// main.ts so dossier.json stays current (target <600 KB for the
// artifact_bytes tie-break; hard cap 1.5 MiB).
//
// Outside the grader's container, MAKEFUN_OUTPUT_DIR stands in for /output:
//   mkdir -p /tmp/radar-out && MAKEFUN_OUTPUT_DIR=/tmp/radar-out node main.ts --input /path/to/snapshot.json

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));

/** The scorer's own caps: the text cap shapes the bytes, the rest only refuse. */
const TEXT_MAX_BYTES = 65_536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524_288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

/** The value of --name <value>, or the fallback when the flag is absent. */
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const withEquals = process.argv.find((a) => a.startsWith(`--${name}=`));
  return withEquals === undefined ? fallback : withEquals.slice(name.length + 3);
}

const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(
    `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input\n`,
  );
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');

const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const { board, radar } = buildRadar(snapshot);
const issue = boardIssue(board, snapshot);
if (issue !== null) {
  process.stderr.write(`token radar: the model wrote a board the gate refuses: ${issue}\n`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
// The gate reads farm_steps as an array of STRINGS (3-12 per row, 20-600
// chars). Internally the model keeps them as objects (text + cost + hours)
// for the cost/hours sums in boardIssue; only the board.json serialization
// flattens them to their texts. Every other row field is unchanged.
const boardJson = {
  rows: board.map((r) => ({ ...r, farm_steps: r.farm_steps.map((s) => s.text) })),
};
writeFileSync(join(out, 'board.json'), `${JSON.stringify(boardJson)}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));

/** Copy one directory's regular files into `to`, skipping names that start with a dot. */
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}

copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3) {
  process.stderr.write(
    `token radar: screenshots/ holds ${shots.length} image${shots.length === 1 ? '' : 's'}: hand in 3, one per dashboard view\n`,
  );
  process.exit(1);
}
for (const name of shots) {
  if (!IMAGE_NAME.test(name)) {
    process.stderr.write(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters\n`);
    process.exit(1);
  }
}

// The dossier is written last: the scorer rebuilds it from this /output and compares bytes.
writeFileSync(
  join(out, 'dossier.json'),
  buildDossier(out, {
    text_max_bytes: TEXT_MAX_BYTES,
    screenshots: SCREENSHOT_CAPS,
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }),
);

const k = radar.kpis;
process.stdout.write(
  `token radar: ${snapshot.protocols.length} protocols, ${snapshot.watchlist.length} on the watchlist, ` +
    `${board.length} rows scored (${radar.early_size} early, ${radar.live_size} live set aside), ` +
    `${k.farm_rows} FARM / ${k.conditional_rows} CONDITIONAL / ${k.watch_rows} WATCH / ${k.skip_rows} SKIP, ` +
    `champion ${radar.benchmark.champion}, board sha256 ${radar.board_sha256.slice(0, 8)}\n` +
    `token radar: wrote ${join(out, 'board.json')}, ${join(out, 'data.js')}, ` +
    `${join(out, 'dashboard')} (3 files), ${join(out, 'screenshots')} (${shots.length} images) ` +
    `and ${join(out, 'dossier.json')}\n`,
);

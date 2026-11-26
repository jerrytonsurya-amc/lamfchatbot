import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DOCX = path.join(ROOT, 'SCCL_LAMF_Program_Document_V3.0 1.docx');

/** Interest rate now starts from 9.75% p.a.; the fixed 10.5% launch rate and the 9.5% floor are retired. */
const REPLACEMENTS = [
  [
    'Interest Rate Dynamic pricing in range 9.5%–15% per annum Interest Rate (Launch) Fixed – 10.5% per annum',
    'Interest Rate Starting from 9.75% per annum (dynamic pricing based on sanctioned limit, credit score and mutual fund type)',
  ],
  [
    'Rate once sanctioned is fixed for the loan tenure and is not revised mid-tenure. At launch, a fixed interest rate of 10.5% per annum applies.',
    'Rate once sanctioned is fixed for the loan tenure and is not revised mid-tenure. Interest rates start from 9.75% per annum.',
  ],
  ['will fall within the range of 9.5% to 15% per annum', 'will start from 9.75% per annum'],
  ['Current rate: 9.5% - 15% p.a.', 'Interest rates starting from 9.75% p.a.'],
  ['At the current rate of 9.5% - 15% per annum', 'At current rates starting from 9.75% per annum'],
  ['Interest rate outside approved band (< 9.5% or > 15% planned)', 'Interest rate below approved minimum (< 9.75% planned)'],
  ['Interest rate outside approved band (< 9.75% or > 15% planned)', 'Interest rate below approved minimum (< 9.75% planned)'],
  ['Rate within 9.5%–15% p.a.', 'Rate of 9.75% p.a. or above'],
  ['Rate within 9.75%–15% p.a.', 'Rate of 9.75% p.a. or above'],
  ['%–15% p.a. Credit Committee', 'Credit Committee'],
  [
    'Interest rate: dynamic pricing in the range 9.5% to 15% per annum; at launch, fixed at 10.5% per annum',
    'Interest rate: starting from 9.75% per annum (dynamic pricing)',
  ],
  ['LAMF Interest Rate (Dynamic Pricing, Fixed 10.5% at Launch)', 'LAMF Interest Rate (Starting from 9.75% per annum)'],
  ['At launch, LAMF is offered at a fixed interest rate of 10.5% per annum.', 'Interest rates for LAMF start from 9.75% per annum.'],
  [" Under SCCL's dynamic pricing model, the applicable rate falls within the range of 9.5% to 15% per annum.", ''],
  [
    'The interest rate falls within 9.5% to 15% per annum and is determined at origination based on three parameters:',
    'Rates start from 9.75% per annum, and your exact rate is determined at origination based on three parameters:',
  ],
  [' At launch, a fixed rate of 10.5% per annum applies.', ''],
  [
    'which means the rate is set at origination within 9.5% to 15% per annum based on',
    'which means the rate is set at origination, starting from 9.75% per annum, based on',
  ],
  [' At launch, the rate is fixed at 10.5% per annum.', ''],
];

export function patchInterestInText(text) {
  let next = text;
  for (const [from, to] of REPLACEMENTS) next = next.split(from).join(to);
  return next;
}

function patchStringsDeep(value) {
  if (typeof value === 'string') return patchInterestInText(value);
  if (Array.isArray(value)) return value.map(patchStringsDeep);
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) value[key] = patchStringsDeep(value[key]);
  }
  return value;
}

function patchJsonFile(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const patched = JSON.stringify(patchStringsDeep(JSON.parse(raw)));
  if (patched !== JSON.stringify(JSON.parse(raw))) {
    fs.writeFileSync(filePath, patched);
    console.log(`Patched ${path.relative(ROOT, filePath)}`);
  }
}

function walkJson(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkJson(full);
    else if (entry.name.endsWith('.json')) patchJsonFile(full);
  }
}

function patchDocx() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lamf-docx-'));
  execSync(`unzip -q "${DOCX}" -d "${tmpDir}"`);
  const xmlPath = path.join(tmpDir, 'word/document.xml');
  const original = fs.readFileSync(xmlPath, 'utf8');
  const patched = patchInterestInText(original);
  if (patched !== original) {
    fs.writeFileSync(xmlPath, patched);
    fs.rmSync(DOCX);
    execSync(`cd "${tmpDir}" && zip -q -r "${DOCX}" .`);
    console.log('Patched program document.');
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  patchJsonFile(path.join(ROOT, 'data', 'knowledge-index.json'));
  walkJson(path.join(ROOT, 'data', 'catalogs'));
  patchDocx();
  console.log('Interest rate patch complete.');
}

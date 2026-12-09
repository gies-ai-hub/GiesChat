#!/usr/bin/env node
/**
 * Writes docs/licensing/third-party-licenses.md: every npm package GiesChat installs and its license.
 * The policy it applies is in docs/security/maintenance-process.md.
 *
 * Usage, after `npm ci`:  node config/license-report.js
 *
 * Reads package-lock.json and each installed package's package.json. It works offline.
 * When a package declares no license, it reads the package's LICENSE file to recognize common texts.
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const outFile = path.join(root, 'docs', 'licensing', 'third-party-licenses.md');

const ALLOWED = [
  'MIT',
  'MIT-0',
  'ISC',
  'BSD',
  'BSD-2-Clause',
  'BSD-3-Clause',
  '0BSD',
  'Apache-2.0',
  'Unlicense',
  'CC0-1.0',
  'BlueOak-1.0.0',
  'Python-2.0',
  'Zlib',
  'WTFPL',
  'W3C-20150513',
];
const REVIEW = /LGPL|MPL|EPL|CC-BY|CDDL|Artistic|Sustainable-Use/i;

/**
 * Licenses checked by hand, for packages whose metadata is missing or unclear. [name pattern, license, note]
 * Platform binaries for other operating systems aren't installed locally, so their files can't be read.
 */
const VERIFIED = [
  [/^pause$/, 'MIT', 'stated in its README'],
  [/^precond$/, 'MIT', 'stated in its README'],
  [/^fsevents$/, 'MIT', 'macOS-only build tool binary'],
  [/^@img\/sharp-libvips-/, 'LGPL-3.0-or-later', 'libvips binary used by sharp, server side'],
  [/^@img\/sharp-(?!libvips)/, 'Apache-2.0 AND LGPL-3.0-or-later', 'sharp platform binary'],
  [
    /^@codesandbox\/nodebox$/,
    'Sustainable-Use-1.0',
    'source-available, not open source: internal or non-commercial use only. Used by the Artifacts preview (sandpack).',
  ],
];
const BLOCK = /(^|[^L])GPL|AGPL|SSPL|BUSL|Commons-Clause/i;

/** Reads the license a package declares, or recognizes it from its LICENSE file. */
function readLicense(dir, lockLicense) {
  let declared = lockLicense;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    declared = pkg.license ?? pkg.licenses ?? declared;
  } catch {
    /* not installed on this platform (optional dependency) */
  }
  if (Array.isArray(declared)) {
    declared = declared.map((l) => l.type ?? l).join(' OR ');
  }
  if (declared && typeof declared === 'object') {
    declared = declared.type;
  }
  if (declared && !/see license/i.test(declared)) {
    return { license: String(declared), source: 'declared' };
  }
  const file = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license', 'LICENCE']
    .map((f) => path.join(dir, f))
    .find((f) => fs.existsSync(f));
  if (!file) {
    return { license: declared ? String(declared) : 'UNKNOWN', source: 'none' };
  }
  const text = fs.readFileSync(file, 'utf8').slice(0, 3000);
  const guesses = [
    [/Permission is hereby granted, free of charge/i, 'MIT'],
    [/Apache License,?\s+Version 2\.0/i, 'Apache-2.0'],
    [/Permission to use, copy, modify, and\/or distribute/i, 'ISC'],
    [/Redistribution and use in source and binary forms/i, 'BSD'],
    [/GNU LESSER GENERAL PUBLIC LICENSE/i, 'LGPL'],
    [/GNU AFFERO GENERAL PUBLIC LICENSE/i, 'AGPL'],
    [/GNU GENERAL PUBLIC LICENSE/i, 'GPL'],
    [/Mozilla Public License/i, 'MPL-2.0'],
    [/This is free and unencumbered software/i, 'Unlicense'],
    [/CC0|Creative Commons Zero/i, 'CC0-1.0'],
    [/Creative Commons Attribution/i, 'CC-BY'],
  ];
  const hit = guesses.find(([re]) => re.test(text));
  return { license: hit ? hit[1] : 'UNKNOWN', source: hit ? 'LICENSE file' : 'none' };
}

/** allowed | review | blocked | unknown. An "A OR B" expression takes its best option. */
function classify(license) {
  if (!license || license === 'UNKNOWN') return 'unknown';
  const expr = license.replace(/[()]/g, '');
  if (/\sOR\s/i.test(expr)) {
    const order = ['allowed', 'review', 'unknown', 'blocked'];
    return expr
      .split(/\s+OR\s+/i)
      .map(classify)
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))[0];
  }
  const parts = expr.split(/\s+AND\s+/i);
  if (parts.some((p) => BLOCK.test(p))) return 'blocked';
  if (parts.some((p) => REVIEW.test(p))) return 'review';
  if (parts.every((p) => ALLOWED.includes(p.trim()))) return 'allowed';
  return 'unknown';
}

const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
const seen = new Map();
for (const [p, meta] of Object.entries(lock.packages)) {
  if (!p || meta.link || !p.includes('node_modules/')) continue;
  const name = p.slice(p.lastIndexOf('node_modules/') + 'node_modules/'.length);
  const key = `${name}@${meta.version}`;
  let { license, source } = readLicense(path.join(root, p), meta.license);
  let note = '';
  const verified = VERIFIED.find(([re]) => re.test(name));
  if (verified && (classify(license) !== 'allowed' || source === 'none')) {
    [, license, note] = verified;
  }
  const prev = seen.get(key);
  const dev = !!meta.dev && (prev ? prev.dev : true);
  seen.set(key, { name, version: meta.version, license, note, dev, cls: classify(license) });
}

const rows = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
const prod = rows.filter((r) => !r.dev);
const count = (list, cls) => list.filter((r) => r.cls === cls).length;
const table = (list, withNotes = false) =>
  [
    `| Package | Version | License | Ships to production |${withNotes ? ' Note |' : ''}`,
    `|---|---|---|---|${withNotes ? '---|' : ''}`,
  ]
    .concat(
      list.map(
        (r) =>
          `| ${r.name} | ${r.version} | ${r.license} | ${r.dev ? 'no (dev only)' : 'yes'} |` +
          (withNotes ? ` ${r.note} |` : ''),
      ),
    )
    .join('\n');
const byLicense = {};
for (const r of prod) byLicense[r.license] = (byLicense[r.license] ?? 0) + 1;

const md = `# Third-party licenses

Generated by \`node config/license-report.js\` from \`package-lock.json\` and the installed packages.
Don't edit this file by hand. Regenerate it after dependency changes.
The policy is in [maintenance-process.md](../security/maintenance-process.md#licenses).

GiesChat itself is MIT licensed (see \`LICENSE\`, inherited from LibreChat).

## Summary

| | All packages | Production only |
|---|---|---|
| Packages | ${rows.length} | ${prod.length} |
| Allowed | ${count(rows, 'allowed')} | ${count(prod, 'allowed')} |
| Needs review (LGPL, MPL, CC-BY and similar) | ${count(rows, 'review')} | ${count(prod, 'review')} |
| Blocked (GPL, AGPL, SSPL) | ${count(rows, 'blocked')} | ${count(prod, 'blocked')} |
| Unknown | ${count(rows, 'unknown')} | ${count(prod, 'unknown')} |

## Packages that need a decision or a note

${table(
  rows.filter((r) => r.cls !== 'allowed'),
  true,
)}

## Production packages by license

| License | Packages |
|---|---|
${Object.entries(byLicense)
  .sort((a, b) => b[1] - a[1])
  .map(([l, n]) => `| ${l} | ${n} |`)
  .join('\n')}

## All production packages

<details>
<summary>${prod.length} packages</summary>

${table(prod)}

</details>
`;

fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, md);
console.log(
  `Wrote ${path.relative(root, outFile)}: ${rows.length} packages, ` +
    `${count(rows, 'review')} review, ${count(rows, 'blocked')} blocked, ${count(rows, 'unknown')} unknown.`,
);

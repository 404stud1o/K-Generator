// Builds a release page's text: that version's section of CHANGELOG.md, then the standard
// download and first-launch notes. Usage: node release-notes.mjs <version> <output file>
import { readFileSync, writeFileSync } from 'node:fs';

const [version, out] = process.argv.slice(2);
if (!version || !out) throw new Error('usage: release-notes.mjs <version> <output file>');
const v = version.replace(/^v/, '');
const log = readFileSync(new URL('../../CHANGELOG.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const footer = readFileSync(new URL('../release-footer.md', import.meta.url), 'utf8');

const sections = log.split(/^## /m).slice(1);
const mine = sections.find((s) => s.split('\n')[0].trim().split(/\s+/)[0] === v);
const body = mine ? mine.split('\n').slice(1).join('\n').trim() : '';
const notes = (body ? `## What's new in ${v}\n\n${body}\n\n` : '') + footer;
writeFileSync(out, notes);
console.log(body ? `notes for ${v}: ${body.split('\n').length} lines` : `no CHANGELOG section for ${v}; standard notes only`);

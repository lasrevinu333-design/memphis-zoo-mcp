// Test-only view of the shipping backup projection. Read the three pure
// helpers and the output settings without starting the backup entry point.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {types} from 'node:util';

const source=readFileSync(new URL('../../production-backup.mjs',import.meta.url),'utf8');
const start=source.indexOf('function quoteIdentifier(value) {');
const settings=source.indexOf('const backupNativeTextOutputStatements = Object.freeze([',start);
const end=source.indexOf(']);',settings);
assert.ok(start>0 && settings>start && end>settings);
export const projectionSource=source.slice(start,end+3);
assert.equal(createHash('sha256').update(projectionSource).digest('hex'),
 '5f36e4327f207e93599e7411d706cecffaea672acd0bc689d6bc5a60fdc4c524');
export const {quoteIdentifier,qualified,backupTextColumnsProjection,backupNativeTextOutputStatements}=
 new Function('types','Buffer',projectionSource+
 '\nreturn {quoteIdentifier,qualified,backupTextColumnsProjection,backupNativeTextOutputStatements};')(types,Buffer);

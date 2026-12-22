// Archived packet paths describe the original evidence. Never open them.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const records=new Map([
 ['a1f1dbb6826ba09ff3a81332632c0ba433ed6770e9fb48efc009382eccdfdeb1',
  ['custodial-six-person-handout-20260926.json','83e51fe5df075327d2c8a4c55fd7a339463a2ff3b02bb73b9d433293aafb8165','sourceSha256']],
 ['925751c37e454e0fadb9d88eb57a46dd6a47c1ffe19deadf85189ad9bba2f0aa',
  ['custodial-six-person-handout-20260928.json','4e0f1577b9f8f0b21560e059fde50d6c386aab8a4d7debe0deabb0b20010820d','source_pdf_sha256']]
]);

export function historicalHandout({pdfSha256,jsonSha256}){
 assert.ok(records.has(pdfSha256),'Unknown historical handout');
 const [file,expected,field]=records.get(pdfSha256);
 if(field==='source_pdf_sha256'||jsonSha256!==undefined)assert.equal(jsonSha256,expected);
 const path=fileURLToPath(new URL('./schedule-history/'+file,import.meta.url));
 const bytes=readFileSync(path);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),expected,'Historical handout changed');
 const data=JSON.parse(bytes);
 assert.equal(data[field],pdfSha256);
 return {path,data};
}

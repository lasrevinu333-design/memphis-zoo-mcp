import assert from 'node:assert/strict';
import {parseManualEventTexts} from '../src/manual-events-parser.js';
const now=new Date('2026-12-01T18:00:00Z');
const parse=texts=>parseManualEventTexts({texts,now});
const names=['Synthetic Gala','Museum Lunch','School Tour','Synthetic Gala'];
const inputs=names.map(name=>'Event Name: '+name+'\nEvent Area: Event Center\nDate: 12/22/2026');
for(const series of [inputs,inputs.toReversed(),Array(200).fill(inputs[1])]){
  const result=parse(series);
  assert.equal(result.length,series.length);
  for(const [i,text] of series.entries()){
    const [isolated]=parse([text]);
    assert.equal(result[i].source_index,i);
    assert.deepEqual(result[i],{...isolated,source_index:i});
    assert.equal(result[i].raw_text,text.replaceAll('\n',' | '));
  }
}
for(const source_index of [null,false,true,'','0','1',[],{},-1,0.5,999,undefined,0,1]){
  assert.throws(()=>parse([inputs[0],{source_index,raw_text:inputs[1]}]),/nonempty event rows/);
}
for(const bad of [[],[' '],null,[null],['x'.repeat(40001)],Array(201).fill('x'),Array(10).fill('界'.repeat(40000))])
  assert.throws(()=>parse(bad),/nonempty event rows/);
console.log('PASS deterministic event source identity, duplicate rows, reordered input, malformed records and bounds');

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {consolidateScheduleItems} from '../src/schedule-display.js';

const rows=[
 {group_code:'A',name:'Aquarium',coverage_start:'06:00',coverage_end:'09:45'},
 {group_code:'Z',name:'Zebra Restrooms',coverage_start:'07:00',coverage_end:'09:45'},
 {group_code:'B',name:'Bonobos Restrooms',coverage_start:'06:00',coverage_end:'09:45'},
 {group_code:'C',name:'China service area',is_public_restroom:true,coverage_start:'06:00',coverage_end:'09:45'},
 {group_code:'N',name:'Nocturnal',coverage_start:'06:00',coverage_end:'09:45'},
].map(r=>({...r,coverage_purpose:'deep_clean',service_mode:'scan_tracked'}));
const original=JSON.stringify(rows);
const view=consolidateScheduleItems(rows);
assert.deepEqual(view.items.map(r=>r.name),['Bonobos Restrooms','China service area','Zebra Restrooms','Aquarium','Nocturnal'],'restroom-first alphabetic within the morning section, not input/time order');
assert.equal(JSON.stringify(rows),original,'display sorting does not rewrite authority rows');
assert.equal(view.items.find(r=>r.name==='Zebra Restrooms').coverage_start,'07:00 AM','original later start remains visible');
assert.doesNotMatch(view.sections[0].title,/full clean/i,'morning presentation does not mandate full cleaning');
const mixed=consolidateScheduleItems([...rows,{name:'A Restroom',group_code:'L',coverage_purpose:'lunch_coverage',coverage_start:'12:00',coverage_end:'13:00',occurrence_id:'loan-one'}]);
assert.deepEqual(mixed.sections.map(r=>r.key),['morning','lunch'],'category order never crosses semantic/lunch sections');
assert.equal(mixed.sections[1].items[0].coverage_end,'01:00 PM');
const pdf=readFileSync(new URL('./render-october-candidate-pdfs.mjs',import.meta.url),'utf8');
assert.match(pdf,/compareScheduleDisplayItems/,'PDF must use same owning category/name comparator');
assert.doesNotMatch(pdf,/'Initial clean'/,'PDF must not require full cleaning based on morning time');
const scheduleApi=readFileSync(new URL('../src/schedule-api.js',import.meta.url),'utf8');
assert.doesNotMatch(scheduleApi,/Morning Full Clean Schedule/,'fallback schedule page cannot mandate full cleaning either');
// Repeated visits in the same section and area use actual time rather
// than the formatted AM/PM label. Each original occurrence stays distinct.
const visits=[['14:00','15:00'],['08:00','13:00'],['12:00','13:00'],['08:00','10:00'],['00:00','01:00']]
 .map(([coverage_start,coverage_end],i)=>({name:'Teton Restroom',group_code:'TETON',coverage_purpose:'area_owner',
  occurrence_id:String(i),coverage_start,coverage_end}));
for(const input of [visits,[...visits].reverse()]){
 const ordered=consolidateScheduleItems(input);
 assert.deepEqual(ordered.items.map(v=>v.occurrence_id),['4','3','1','2','0']);
 assert.deepEqual(ordered.sections[0].items,ordered.items);
}
console.log('SCHEDULE_DISPLAY_ORDER_PASS (category, repeated visits, renderer and fallback wiring)');

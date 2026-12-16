import assert from 'node:assert/strict';
import { consolidateScheduleItems, summarizeScheduleAreas } from '../src/schedule-display.js';
import { summarizeEmployeeWorkStatus } from '../src/ai/memphis-ai-work-status.js';

const rows = [
  { location_group_id: 'g1', group_code: 'AQUARIUM', group_name: 'Aquarium', coverage_purpose: 'deep_clean', coverage_start: '06:00 AM', coverage_end: '09:45 AM', source_type: 'coverage_template', included_locations: ['Aquarium', 'Aquarium'], is_current: false },
  { location_group_id: 'g1', group_code: 'AQUARIUM', group_name: 'Aquarium', coverage_purpose: 'area_owner', coverage_start: '09:45 AM', coverage_end: '03:00 PM', source_type: 'coverage_template', included_locations: ['Aquarium'], is_current: true },
  { location_group_id: 'g1', group_code: 'AQUARIUM', group_name: 'Aquarium', coverage_purpose: 'area_owner', coverage_start: '09:45 AM', coverage_end: '10:00 AM', source_type: 'coverage_template:lunch_split_before', included_locations: ['Aquarium'], is_current: false },
  { location_group_id: 'g1', group_code: 'AQUARIUM', group_name: 'Aquarium', coverage_purpose: 'area_owner', coverage_start: '11:00 AM', coverage_end: '03:00 PM', source_type: 'coverage_template:lunch_split_after', included_locations: ['Aquarium'], is_current: false },
  { location_group_id: 'g2', group_code: 'CHINA', group_name: 'China', coverage_purpose: 'lunch_coverage', coverage_start: '12:00 PM', coverage_end: '01:00 PM', source_type: 'lunch_coverage', included_locations: ['China'], is_current: false },
];

const consolidated = consolidateScheduleItems(rows);
assert.equal(consolidated.sections.length, 3);
assert.deepEqual(consolidated.sections.map((section) => section.key), ['morning', 'assigned', 'lunch']);
assert.equal(consolidated.items.filter((item) => item.name === 'Aquarium').length, 2, 'Aquarium should appear once in morning and once in assigned, not once per raw segment');
const assignedAquarium = consolidated.items.find((item) => item.name === 'Aquarium' && item.section_key === 'assigned');
assert.ok(assignedAquarium);
assert.equal(assignedAquarium.source_rows, 3);
assert.equal(assignedAquarium.time_ranges.length, 1, 'Overlapping lunch-split rows must collapse into one display window');
assert.equal(assignedAquarium.time_label, '09:45 AM – 03:00 PM');
assert.equal(assignedAquarium.is_current, true);
assert.deepEqual(assignedAquarium.included_locations, ['Aquarium']);

const areas = summarizeScheduleAreas(rows);
assert.equal(areas.find((section) => section.key === 'assigned').items.length, 1);

const workStatus = summarizeEmployeeWorkStatus({
  ok: true,
  employee_name: 'Test Employee',
  service_date: '2026-07-15',
  weekday: 'Wednesday',
  work_status: 'working_assigned',
  shift: { shift_start: '06:00:00', shift_end: '15:00:00', lunch: '10:00-11:00' },
  assignments: rows.map((row) => ({ ...row, coverage_start: row.coverage_start.replace(/ AM| PM/g, ''), coverage_end: row.coverage_end.replace(/ AM| PM/g, '') })),
});
assert.equal((workStatus.match(/Aquarium/g) || []).length, 2, 'Memphis work-status answer should list a location once per meaningful schedule phase');
assert.match(workStatus, /Morning Assigned Areas/);
assert.match(workStatus, /Assigned Areas/);

for(const [start,end,label] of [['12:00','12:30','12:00 PM – 12:30 PM'],['12:00','13:30','12:00 PM – 01:30 PM']]){
  const input=[{location_group_id:'actual-lunch',group_name:'Accepted actual window',coverage_purpose:'lunch_coverage',coverage_start:start,coverage_end:end,is_current:true}],before=JSON.stringify(input);
  const view=consolidateScheduleItems(input);
  assert.equal(view.sections[0].title,'Lunch Coverage');assert.equal(view.items[0].section_title,'Lunch Coverage');
  assert.equal(view.items[0].time_label,label);assert.equal(view.items[0].is_current,true);assert.equal(JSON.stringify(input),before);
}
const unknown=[{location_group_id:'unknown-lunch',group_name:'Unknown window',coverage_purpose:'lunch_coverage',coverage_start:null,coverage_end:null,is_current:false}];
const unknownBefore=JSON.stringify(unknown),unknownView=consolidateScheduleItems(unknown);
assert.equal(unknownView.sections[0].title,'Lunch Coverage');assert.equal(unknownView.items[0].is_current,false);
assert.equal(unknownView.items[0].time_label,'');assert.equal(unknownView.items[0].coverage_end,null);assert.equal(JSON.stringify(unknown),unknownBefore);
console.log('ACTUAL_LUNCH_DISPLAY_WINDOW_CASES_PASS');
console.log('SCHEDULE_DISPLAY_TESTS_PASS');
await import('./schedule-display-order-tests.mjs');

for (const start of ['05:00','09:44','09:45','09:46','13:00']) {
  const {items,sections}=consolidateScheduleItems([{...rows[1],coverage_start:start,coverage_end:'15:00'}]);
  assert.deepEqual(sections.map(s=>s.key),['assigned']);
  assert.equal(items[0].creates_deep_clean,false);
  assert.equal(items[0].coverage_purpose,'area_owner');
}
const whole=consolidateScheduleItems([{...rows[1],coverage_start:'05:00',coverage_end:'09:45'},
  {...rows[1],coverage_start:'09:45',coverage_end:'14:00'}]);
assert.equal(whole.items.length,1);
assert.equal(whole.items[0].time_label,'05:00 AM – 02:00 PM');

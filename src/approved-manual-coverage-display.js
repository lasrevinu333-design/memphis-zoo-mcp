import {ACCEPTED_SEVEN_DATA_DIGEST} from './accepted-seven-manual-week.js';
import {openings} from './regular-week-projection.js';
import {managerFrame,regularWeekScope} from './regular-week-scope.js';
import assert from 'node:assert/strict';
import {postgresJsonbContentDigest} from './static-weekly-schedule-program.js';

const dateAt = (start, index) => new Date(Date.parse(start + 'T12:00Z') + index * 86400000).toISOString().slice(0, 10);

// Compare required source time with bound assigned time. Open windows are
// display data only and do not become projection rows or employee duties.
export function approvedManualUncoveredWindows({version, assignments, frameStart}) {
 const covered = new Map(), required = new Map();
 for (const row of assignments) {
  const {service_date:date, work_snapshot:work} = row;
  if (row.status !== 'assigned' || !row.owner_slot_id || !(row.owner_person_id || row.owner_kind === 'CONTRACTOR_CAPACITY')) continue;
  const key = date + ':' + work.locationCodeSnapshot;
  if (!covered.has(key)) covered.set(key, []);
  covered.get(key).push(work.window);
 }
 for (const parent of version.assignments) {
  if (!parent.required) continue;
  const key = parent.dayOfWeek + ':' + parent.locationCodeSnapshot;
  if (!required.has(key)) required.set(key, {weekday:parent.dayOfWeek, code:parent.locationCodeSnapshot,
   area:parent.locationNameSnapshot, windows:[]});
  required.get(key).windows.push(parent.window);
 }
 // The fixed assignments begin at the first owner's arrival. The two
 // earlier Monday requirements have no owner row. Use the editor's opening
 // rule before subtracting actual coverage, including partial relief.
 // Edited weeks already carry their opening requirements as explicit rows.
 if(version.manualGroupRatingAuthority?.acceptedManualDataDigest===ACCEPTED_SEVEN_DATA_DIGEST){
  const monday=version.assignments.filter(a=>a.required&&a.dayOfWeek===1)
   .map(a=>({weekday:a.dayOfWeek,area:a.locationCodeSnapshot,start:a.window.start}))
   .sort((a,b)=>a.start.localeCompare(b.start));
  for(const {area,start,end} of openings(monday)){
   required.get('1:'+area).windows.push({start,end});
  }
 }
 const gaps = [];
 for (let i=0; i<7; i++) {
  const serviceDate = dateAt(frameStart,i), weekday = new Date(serviceDate + 'T12:00Z').getUTCDay();
  for (const area of required.values()) {
   if (area.weekday !== weekday) continue;
   const actual = (covered.get(serviceDate + ':' + area.code) || []).toSorted((a,b)=>a.start.localeCompare(b.start));
   const missing = [];
   const add = (start,end) => {
    const previous = missing.at(-1);
    if (previous?.end === start) previous.end = end;
    else missing.push({serviceDate,area:area.area,start,end});
   };
   for (const window of area.windows.toSorted((a,b)=>a.start.localeCompare(b.start))) {
    let start = window.start;
    for (const work of actual) {
     if (work.end <= start) continue;
     if (work.start >= window.end) break;
     if (start < work.start) add(start,work.start);
     start = work.end;
     if (start >= window.end) break;
    }
    if (start < window.end) add(start,window.end);
   }
   gaps.push(...missing);
  }
 }
 return gaps.sort((a,b)=>a.serviceDate.localeCompare(b.serviceDate)||a.start.localeCompare(b.start)
  ||a.area.localeCompare(b.area)||a.end.localeCompare(b.end));
}

export async function withApprovedManualStaffingCoverage(command, readSource) {
 const supported = w=>['approved-manual-period-v1','regular-week-v1'].includes(w.compilerVersion);
 if (command?.state !== 'PREPARED' || !command.preview?.weeks?.some(supported)) return command;
 const weeks = [];
 for (const week of command.preview.weeks) {
  if (!supported(week)) { weeks.push(week);continue; }
  assert.match(week.sourceDigest,/^[a-f0-9]{64}$/);
  const registered = await readSource(week.publicationId,week.week_start);
  const regular = week.compilerVersion==='regular-week-v1';
  const input = registered?.compiler_input;
  // An edited publication retains its original source digest across all
  // issued frames. Keep the actual dates on the rows used for accounting.
  const source = {...input,serviceDate:regular?input?.version?.effectiveStart:week.week_start,exceptions:[]};
  if (registered?.publication_id!==week.publicationId || registered?.version_id!==week.versionId
   || source.version?.publicationId!==week.publicationId || source.version?.id!==week.versionId
   || Boolean(regularWeekScope(registered))!==regular
   || (regular && (input.serviceDate!==week.week_start || managerFrame(registered,week.week_start)!==week.week_start
    || dateAt(week.week_start,6)!==week.week_end))
   || postgresJsonbContentDigest(source)!==week.sourceDigest)
   throw Object.assign(new Error('The prepared coverage source changed. Read the original staffing command.'),{code:'staffing_approved_original_source_changed'});
  // Keep the existing Web field for the uncovered-work table, including
  // opening, closing and any gap between assigned windows.
  const prearrivalUnowned = approvedManualUncoveredWindows({version:source.version,assignments:week.assignments,frameStart:week.week_start});
  weeks.push({...week,prearrivalUnowned});
 }
 return {...command,preview:{...command.preview,weeks}};
}

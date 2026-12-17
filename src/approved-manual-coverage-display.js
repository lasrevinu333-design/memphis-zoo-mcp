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

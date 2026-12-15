// The sealed 304 scheduler predates the live off-day absence repair. Exercise
// three actual shifts across two frames, regardless of the activation weekday.
// Current off-day PTO and daily absence cases run separately in the native suite.
import assert from 'node:assert/strict';

export function staffedRangeEmployee(week,origin) {
 const days=[6,7,8].map(offset=>{
  const weekday=(new Date(origin+'T12:00Z').getUTCDay()+offset)%7;
  const rows=week.days.filter(day=>day.weekday===weekday);
  assert.equal(rows.length,1,'One approved schedule required per weekday');
  return rows[0].employees;
 });
 const person=week.referenceBindings.people.find(p=>
  days.every(rows=>rows.filter(row=>row.name===p.approvedName).length===1));
 assert.ok(person?.employeeId,'Three scheduled shifts required for the archived PTO rehearsal');
 return person.employeeId;
}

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

// The historical read resolves accepted absences by service date. Adding
// a Tuesday inside that seven-day window changes the exception digest even
// when the historical projection row itself has not changed. Keep the
// independent CoverAll scenario out of the read-only history assertion.
export function coverAllTuesday(origin,historyEnd) {
 const day=value=>{
  assert.match(value,/^\d{4}-\d{2}-\d{2}$/);
  const date=new Date(value+'T12:00Z');
  assert.ok(Number.isFinite(date.getTime()));
  assert.equal(date.toISOString().slice(0,10),value);
  return date;
 };
 const date=day(origin),end=day(historyEnd);
 const gap=(end-date)/86400000;
 assert.ok(gap>=-1 && gap<=5,'Expected the historical week to contain the day before activation');
 const first=(2-date.getUTCDay()+7)%7;
 const offset=first<=gap?first+7:first;
 assert.ok(offset>=0 && offset<14,'Tuesday must be in one of the two qualified frames');
 date.setUTCDate(date.getUTCDate()+offset);
 assert.ok(date>end);
 return date.toISOString().slice(0,10);
}

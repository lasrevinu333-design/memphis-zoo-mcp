// PostgreSQL fixes transaction_timestamp() at BEGIN. A check can cross
// midnight or 04:00 before cleanup finishes. Only the civil date at BEGIN
// identifies the employee week. The separate operational read uses 04:00.
import assert from 'node:assert/strict';

const civil=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Chicago',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23'});

// Use the full existing apply job limit from the database snapshot. The
// actual time left in the job is shorter, including time spent on setup.
export const applyMinutes=15;

export function memphisDates(ms){
  const {year,month,day,hour}=Object.fromEntries(civil.formatToParts(ms).map(p=>[p.type,p.value]));
  const today=year+'-'+month+'-'+day;
  const operational=Number(hour)<4?new Date(Date.parse(today)-86400000).toISOString().slice(0,10):today;
  return {today,operational};
}
const jobLimit=1140*60*1000; // production-backup-teton438-rehearsal.yml, secondary VM

function instant(text){
  assert.match(text,/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/);
  const ms=Date.parse(text);
  const canonical=text.includes('.')?text:text.slice(0,-1)+'.000Z';
  assert.ok(Number.isFinite(ms)&&new Date(ms).toISOString()===canonical,
    'Invalid UTC timestamp');
  return ms;
}

export function applyCalendarWindow(transactionAt){
  const start=instant(transactionAt);
  return {first:memphisDates(start),last:memphisDates(start+applyMinutes*60_000)};
}

export function checkScheduleClock(result){
  const week=result.teton438_target_capture.target.current_chicago_week;
  assert.ok(Array.isArray(week)&&week.length===7);
  const observed=instant(week[0].transaction_at),completed=instant(result.completed_at);
  assert.ok(observed<=completed&&completed-observed<=jobLimit,'Schedule transaction outside rehearsal');
  const {today:date}=memphisDates(observed);
  for(const row of week){
    assert.equal(row.transaction_at,week[0].transaction_at,'Mixed schedule transactions');
    assert.equal(row.today,date,'Employee week differs from the Memphis transaction date');
  }
  return {observed,completed};
}

// Called after checking the original run and the three unique jobs.
// GitHub job boundaries have second precision. The VM reports milliseconds.
export function checkScheduleJobs(result,jobs,proof){
  const {observed,completed}=checkScheduleClock(result);
  assert.equal(result.completed_at,proof.result_completed_at);
  const window=name=>{
    const job=jobs.jobs.find(j=>j.name===name);
    assert.equal(job.run_attempt,1);
    const start=instant(job.started_at),end=instant(job.completed_at);
    assert.ok(start<=end,'Reversed job dates');
    return {start,end,exclusive:end+(job.completed_at.includes('.')?1:1000)};
  };
  const source=window('rehearse'),sign=window('sign_current429_vm');
  const signed=instant(proof.attested_at);
  assert.ok(source.start<=observed&&completed<source.exclusive,'Schedule transaction outside original job');
  assert.ok(source.end<=sign.start&&sign.start<=signed&&signed<sign.exclusive&&completed<=signed,
    'Rehearsal and signing times disagree');
}

// The original apply receipt contains aggregate dates only. Check both of
// them against the actual completed job for every consumer of the receipt.
export function checkApplyReadbackDates(record,jobs,elapsed){
  const job=jobs.jobs.find(j=>j.name==='apply_current429');
  assert.ok(jobs.jobs.every(j=>j.run_attempt===1),'Wrong job attempt');
  const start=instant(job.started_at),end=instant(job.completed_at);
  assert.ok(start<=end,'Reversed apply dates');
  // Job timestamps can be truncated to seconds. Account for the complete
  // last tick but never credit a duration beyond the job's 15-minute limit.
  const upper=end-start+(job.completed_at.includes('.')?1:1000);
  assert.ok(Number.isSafeInteger(elapsed)&&elapsed>=0&&elapsed<upper&&elapsed<=applyMinutes*60_000,
    'Apply evidence duration outside original job');
  const first=memphisDates(start),last=memphisDates(end);
  const today=record.sql_employee_week_civil_chicago.today;
  const service=record.sql_operational_day_0400_chicago.service_date;
  assert.ok(first.today<=today&&today<=last.today&&first.operational<=service&&service<=last.operational,
    'Readback dates outside original job');
}

// The server supplies identities, areas, hours of responsibility and the
// original week. A manager edits the seven days, never the authority fields.
const rosterRules = new Map([
  ['cd97111e-cfa0-4228-b4d7-401bc7a5ac13', ['TETON','NORTH_WEST_PASSAGE','EAST_END_RESTROOMS']],
  ['3da709bb-2223-4e15-8e3a-db02e3f32e97', ['ZAMBEZI','PRIMATE_PAVILLION']],
  ['30ec85e0-a579-45a8-9c27-c164e77a9190', ['EAST_ADMIN','WEST_ADMIN']]
]);
const tammy='cd97111e-cfa0-4228-b4d7-401bc7a5ac13';
// Normal ownership combines the protected geography with the approved
// seven-person routes. Temporary relief and inherited calls remain separate.
const permittedAreas=new Map([
  [tammy,[...rosterRules.get(tammy),'CHINA']],
  ['3da709bb-2223-4e15-8e3a-db02e3f32e97',[
    'AQUARIUM','CATHOUSE_CAFE_RESTROOMS','CAT_COUNTRY','COURTYARD_RESTROOMS','EDUCATION','EVENT_CENTER',
    'EXPO','HERPETARIUM','KOMODOS','MEMMEX_RESTROOMS','NOCTURNAL','PRIMATE_CANYON','PRIMATE_PAVILLION',
    'TROPICAL_BIRDS','ZAMBEZI','BREEZEWAY_RESTROOMS']],
  ['30ec85e0-a579-45a8-9c27-c164e77a9190',[
    'BREEZEWAY_RESTROOMS','CATHOUSE_CAFE_RESTROOMS','COURTYARD_RESTROOMS','EAST_ADMIN','EXPO','WEST_ADMIN',
    'NOCTURNAL','PRIMATE_CANYON','EDUCATION','CAT_COUNTRY']]
]);
const alijah='77d50e9a-6338-43b1-aed5-9f47d7129466';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const time=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
function expect(ok,message){if(!ok)throw new Error(message);}
function keys(value,required){
  expect(value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===required.length
    &&required.every(k=>Object.hasOwn(value,k)),'The schedule has an unexpected format.');
}
const mins=v=>Number(v.slice(0,2))*60+Number(v.slice(3));
const clock=n=>String(Math.floor(n/60)).padStart(2,'0')+':'+String(n%60).padStart(2,'0');
const validTime=v=>typeof v==='string'&&time.test(v);
export function dateForWeekday(start,weekday){
  const date=new Date(start+'T12:00Z');
  expect(typeof start==='string'&&/^[1-9]\d{3}-\d\d-\d\d$/.test(start)&&Number.isFinite(+date)
    &&date.toISOString().slice(0,10)===start&&Number.isInteger(weekday)&&weekday>=0&&weekday<7,'Choose a valid effective date.');
  date.setUTCDate(date.getUTCDate()+(7+weekday-date.getUTCDay())%7);
  return date.toISOString().slice(0,10);
}
export function regularWeekSeed(week,effectiveStart,hires=[]){
  dateForWeekday(effectiveStart,1);
  const original=week.referenceBindings.people;
  const ids=new Map(original.map(p=>[p.approvedName,p.employeeId]));
  const people=original.map(p=>({id:p.employeeId,name:p.approvedName,position:p.slotId}));
  expect(Array.isArray(hires)&&hires.length<=2,'Too many new appointments.');
  for(const h of hires){
    dateForWeekday(h.effectiveStart,1);
    expect([h.employeeId,h.slotId,h.hireId].every(v=>typeof v==='string'&&uuid.test(v))
      &&typeof h.displayName==='string'&&h.displayName.trim().length>=2&&h.displayName.length<=160
      &&h.effectiveStart<=effectiveStart&&!people.some(p=>p.id===h.employeeId||p.position===h.slotId||p.hireId===h.hireId),
      'An appointment is ineligible, duplicated or starts later.');
    people.push({id:h.employeeId,name:h.displayName,position:h.slotId,hireId:h.hireId});
  }
  const groups=week.ratings.map(({group,score})=>({name:group,score,
    code:week.referenceBindings.groups.find(g=>g.approvedGroup===group).referenceCode}));
  const days=week.days.map(day=>{
    const shifts=day.employees.map(p=>({id:ids.get(p.name),start:p.shift.start,end:p.shift.end,
      lunch:p.lunch.start,relief:ids.get(day.lunches.find(l=>l.recipient===p.name).coverer)}));
    const areas=Object.fromEntries(groups.map(g=>{
      const rows=[];
      for(const phase of day.phases){
        const owner=ids.get(phase.owners[g.name]);
        if(!rows.length||rows.at(-1).owner!==owner)
          rows.push({start:rows.length?phase.start:shifts.find(s=>s.id===owner).start,owner});
      }
      return [g.code,rows];
    }));
    return {weekday:day.weekday,shifts,areas};
  });
  return {schema:'custodial.regular-week.v1',effectiveStart,people,groups,sourceDigest:week.dataDigest,
    windows:week.days.map(d=>({...d.checkedWindow})),plan:{days}};
}

export function replaceShift(day,id,shift){
  const index=day.shifts.findIndex(s=>s.id===id),prior=day.shifts[index];
  if(!shift){
    if(!prior)return;
    day.shifts.splice(index,1);
    for(const rows of Object.values(day.areas))for(const row of rows)if(row.owner===id)row.owner=null;
    for(const other of day.shifts)if(other.relief===id)other.relief=null;
    return;
  }
  if(prior){
    for(const rows of Object.values(day.areas))if(rows[0].owner===id&&rows[0].start===prior.start)rows[0].start=shift.start;
    day.shifts[index]=shift;
  }else day.shifts.push(shift);
}
export function reviewRegularWeek(seed,plan){
  keys(plan,['days']);
  expect(Array.isArray(plan.days)&&plan.days.length===7,'A recurring week requires seven days.');
  const people=new Map(seed.people.map(p=>[p.id,p.name]));
  const known=id=>id===null||people.has(id);
  const codes=seed.groups.map(g=>g.code);
  const counts=[],issues=[],changes=[],gaps=[],assignments=[],lunches=[],coverage=[],loads=[];
  for(const [index,day] of plan.days.entries()){
    keys(day,['weekday','shifts','areas']);
    const source=seed.plan.days[index],weekday=source.weekday,date=dateForWeekday(seed.effectiveStart,weekday);
    // A later edit compares with the issued plan. The original daily
    // coverage obligations and the approved lunch exceptions stay fixed.
    const previous=seed.savedPlan?.days[index]??source;
    expect(previous.weekday===weekday,'Published day no longer matches its source.');
    const problem=reason=>issues.push({date,weekday,reason});
    const window=seed.windows[index];
    expect(day.weekday===weekday&&Array.isArray(day.shifts)&&day.shifts.length<=people.size,'Invalid day or staffing count.');
    keys(day.areas,codes);
    const working=new Map();
    counts.push(day.shifts.length);
    for(const shift of day.shifts){
      keys(shift,['id','start','end','lunch','relief']);
      const {id,start,end,lunch,relief}=shift;
      expect(people.has(id)&&known(relief)&&!working.has(id),'Unknown or repeated employee.');
      expect([start,end,lunch].every(validTime),'Enter times in 24-hour format.');
      const a=mins(start),b=mins(end),t=mins(lunch);
      const person=people.get(id);
      const prior=source.shifts.find(s=>s.id===id);
      if(a>=b||t<=a||t+60>=b)problem(person+' needs an uninterrupted one-hour lunch within the shift.');
      if((!prior||prior.start!==start||prior.end!==end||prior.lunch!==lunch)&&Math.abs(t+30-(a+b)/2)>30)
        problem(person+' needs lunch within 30 minutes of mid-shift.');
      if(relief===id)problem(person+' cannot provide their own relief.');
      working.set(id,{...shift,lunchEnd:clock(t+60)});
      lunches.push({date,weekday,owner:id,start:lunch,end:clock(t+60),relief});
    }
    for(const p of seed.people){
      const before=previous.shifts.find(s=>s.id===p.id),after=day.shifts.find(s=>s.id===p.id);
      const summary=s=>s?[s.start,s.end,s.lunch,s.relief]:null;
      if(JSON.stringify(summary(before))!==JSON.stringify(summary(after)))
        changes.push({date,weekday,employee:p.id,before:before??null,after:after??null});
    }
    const onShift=(s,at)=>s&&s.start<=at&&at<s.end;
    const atLunch=(s,at)=>s&&s.lunch<=at&&at<s.lunchEnd;
    const score=new Map(day.shifts.map(s=>[s.id,0]));
    function append(list,segment){
      const prev=list.at(-1);
      if(prev&&prev.date===date&&prev.area===segment.area&&prev.end===segment.start
        &&prev.owner===segment.owner&&prev.kind===segment.kind&&prev.forId===segment.forId)
        prev.end=segment.end;
      else list.push({...segment});
    }
    for(const {code:area,name,score:points} of seed.groups){
      const rows=day.areas[area],prior=source.areas[area];
      expect(Array.isArray(rows)&&rows.length>=1&&rows.length<=32,'Each area needs a clear coverage plan.');
      for(const part of rows){
        keys(part,['owner','start']);
        expect(known(part.owner)&&validTime(part.start),'Invalid assignment or time.');
      }
      const last=previous.areas[area];
      if(rows.length!==last.length||rows.some((r,n)=>r.owner!==last[n]?.owner||r.start!==last[n]?.start))
        changes.push({date,weekday,area,before:last,after:rows});
      if(rows.some((r,n)=>r.start>=window.end||(n&&r.start<=rows[n-1].start))){
        problem(name+' needs ordered handoffs before '+window.end+'.');continue;
      }
      const first=rows[0],base=working.get(first.owner);
      if(first.owner!==null&&base&&first.start!==base.start)problem(name+' must start at its regular owner’s shift start.');
      if(first.owner!==null){
        if(first.owner===alijah&&area==='HERPETARIUM'&&weekday!==1)problem('Alijah may own Herpetarium only on Monday.');
        const permitted=permittedAreas.get(first.owner);
        if(permitted&&!permitted.includes(area))problem(people.get(first.owner).split(' ')[0]+' cannot take '+name+' as a regular area.');
        for(const [id,regular] of rosterRules)if(working.has(id)&&regular.includes(area)&&id!==first.owner)
          problem(name+' stays with '+people.get(id)+' when scheduled.');
      }
      if(base)score.set(base.id,score.get(base.id)+points);
      const required=prior[0].start<window.start?prior[0].start:window.start;
      if(first.start>required){
        const gap={date,weekday,area,start:required,end:first.start,owner:null,kind:'uncovered'};
        append(gaps,gap);append(coverage,gap);
      }
      for(const [i,part] of rows.entries()){
        const {owner,start}=part,end=rows[i+1]?.start??window.end,person=working.get(owner);
        const helper=working.get(person?.relief);
        const duty={date,weekday,area,start,end,owner,kind:i?'handoff':'regular'};
        if(person){
          if(start<person.start||end>person.end)problem(name+' falls outside '+people.get(owner)+'’s shift. Change the handoff or mark the time uncovered.');
          else append(assignments,duty);
        }else if(owner!==null)problem(name+' has an owner who is off duty.');
        const times=[...new Set([start,end,...[person,helper].filter(Boolean)
          .flatMap(s=>[s.start,s.end,s.lunch,s.lunchEnd]).filter(t=>t>start&&t<end)])].sort();
        for(let k=0;k<times.length-1;k++){
          const a=times[k],segment={...duty,start:a,end:times[k+1]};
          if(!onShift(person,a))segment.owner=null;
          else if(atLunch(person,a)){
            segment.owner=onShift(helper,a)&&!atLunch(helper,a)&&helper.id!==owner?helper.id:null;
            segment.kind='relief';segment.forId=owner;
          }
          if(!segment.owner){
            segment.kind='uncovered';delete segment.forId;
            append(gaps,segment);
          }
          append(coverage,segment);
        }
      }
    }
    loads.push(Object.fromEntries(score));
  }
  return {counts,issues,changes,gaps,assignments,lunches,coverage,loads};
}

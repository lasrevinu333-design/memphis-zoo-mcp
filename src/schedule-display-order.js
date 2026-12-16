// Presentation only. Never feeds scheduling, workload or accepted source digests.
const label=row=>String(row?.name||row?.group_name||row?.location_name||row?.workSnapshot?.locationNameSnapshot||row?.work_snapshot?.locationNameSnapshot||'').trim();
export function isScheduleRestroom(item){
 return item?.is_public_restroom===true||/restroom|bathroom|toilet|comfort station|family room/i.test(label(item));
}
function coverageKey(row,edge){
 // Consolidated visits already carry minutes. Raw assignments (including
 // print rows) retain their original 24-hour window for the same tie-break.
 const minute=row?.time_ranges?.at(edge==='start'?0:-1)?.[edge];
 return Number.isFinite(minute)?String(minute).padStart(4,'0'):String(row?.['coverage_'+edge]||row?.window?.[edge]||'');
}
export function compareScheduleDisplayItems(left,right){
 const category=Number(isScheduleRestroom(right))-Number(isScheduleRestroom(left));
 return category||label(left).localeCompare(label(right),'en',{sensitivity:'base',numeric:true})
  ||coverageKey(left,'start').localeCompare(coverageKey(right,'start'))
  ||coverageKey(left,'end').localeCompare(coverageKey(right,'end'));
}

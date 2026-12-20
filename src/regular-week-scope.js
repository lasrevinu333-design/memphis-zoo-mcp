import {createHash} from 'node:crypto';
import {canonicalJson} from './static-weekly-schedule-model.js';
import {readCurrentWeekSource} from './accepted-seven-manual-week.js';
import {approvedManualMaterializationFrame} from './approved-manual-recurring-transport.js';
import {approvedManualRecurringFrame} from './approved-manual-recurring-period.js';

// Only manager and Staffing readers use this union. A revision cannot
// authorize a legacy activation, replacement, absence or repeat operation.
export function regularWeekScope(record){
 const v=record?.compiler_input?.version,marker=v?.regularWeekRevision;
 if(marker===undefined)return null;
 if(!marker||marker.schema!=='custodial.regular-week-revision.v1'||v.manualGroupRatingAuthority||
    !/^[a-f0-9]{64}$/.test(marker.reviewedDigest)||marker.reviewedDigest!==v.lunchCoveragePolicy?.sourceDigest||
    !marker.referenceRatings||createHash('sha256').update(canonicalJson(marker.referenceRatings)).digest('hex')
      !==readCurrentWeekSource().fixed.manualGroupRatingAuthority){
  throw Object.assign(new Error('The current regular week could not be verified.'),{code:'static_manual_period_source_changed'});
 }
 return marker;
}
export function managerFrame(record,date){
 if(!regularWeekScope(record))return approvedManualMaterializationFrame(record,date);
 return approvedManualRecurringFrame(record.compiler_input.version.effectiveStart,date).frameStart;
}

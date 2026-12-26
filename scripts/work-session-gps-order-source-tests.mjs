import {mapManagerBinding,recheckMapManager} from '../src/auth/private-map-manager.js';
const managerSession={role:'ops_manager',manager_id:'94000000-0000-4000-8000-000000000001',
  credential_id:'94000000-0000-4000-8000-000000000002',device_id:'synthetic',expires_at:'2099-01-01T00:00:00Z',
  permissions:{schema:'custodial.manager-permissions.v1',read:true,owner:false},token:'original'};
import {surveyedDuringCleaning,offsiteDuringCleaning} from '../src/work-session-offsite.js';
import {validVisitCapture} from '../src/gps-time.js';
import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import vm from 'node:vm';import{pathToFileURL}from'node:url';
import {sanitizeReadOnlySql} from '../src/supabase/read.js';
export async function runWorkSessionGpsOrderSourceTests(root=process.cwd()){
 let checks=0;const eq=(a,b,n)=>{assert.deepEqual(a,b,n);checks++;},match=(s,re,n)=>{assert.match(s,re,n);checks++;};
 const source=fs.readFileSync(path.join(root,'src/index.js'),'utf8'),start=source.indexOf('app.get("/dashboard-api/work-session-alerts", requireOpsManagerAuth,'),end=source.indexOf('\nfunction offlineAuthorityManagerId',start);
 assert.ok(start>0&&end>start);checks++;
 const block=source.slice(start,end),query=block.match(/runReadOnlySql\(`([\s\S]*?)`(?:,\s*\{\s*requireComplete:\s*true\s*\})?\)/)?.[1];assert.ok(query);checks++;
 assert.doesNotThrow(()=>sanitizeReadOnlySql(query));checks++;
 match(query,/order by t\.captured desc nulls last,\s*t\.scanned_at desc, t\.id desc/,'capture order, NULL handling and deterministic receipt tie');
 match(query,/with samples as materialized[\s\S]*?case\s+when c\.stamp ~ [\s\S]*?pg_input_is_valid\(c\.stamp,'timestamptz'\) then c\.stamp::timestamptz/,'the cast only runs after timestamp validation');
 eq((query.match(/::timestamptz/g)||[]).length,1,'no unguarded second date cast');
 match(query,/t\.captured is null or count\(\*\) over \(partition by t\.captured\) > 1/,'missing and equal capture instants remain ambiguous');
 match(query,/max\(t\.scanned_at\) filter \(where t\.captured is null\) over \(\) >= t\.captured/,'a later unreadable sample cannot revive an older measurement');
 match(query,/when c\.stamp ~ '\^\[1-9\]\[0-9\]\{0,14\}\$' and jsonb_typeof[\s\S]*?='number'\s+then to_timestamp\(c\.stamp::float8\/1000\)/,'bound legacy milliseconds before conversion');
 match(query,/from public\.custodial_open_work\(\) work/,'only the existing open-work projection');
 match(query,/where se\.event_type = 'work_position_check'/,'existing GPS event family only');
 for(const member of ['se.session_id = work.session_id',"se.payload_json->>'session_uuid' = work.session_uuid",'work.client_session_id is not null']){
  eq(query.includes(member),true,'existing exact session relation '+member);}
 eq((query.match(/limit 1/g)||[]).length,1,'existing read cardinality unchanged');
 eq(/\b(?:insert|update|delete|alter|grant|revoke)\s/i.test(query),false,'query stays read-only');
 const clock=class extends Date {static now(){return Date.parse('2026-10-09T12:01:02Z');}};
 const evidence={session_uuid:'visit',client_session_id:'visit',original_employee_id:'actor',
  client_latitude:11,client_longitude:22,accuracy_m:7,authoritative:true,authority_scope:'surveyed_location_radius',
  evidence_scope:'active_work_advisory',session_state:'active'};
 const visit={session_uuid:'visit',client_session_id:'visit',session_status:'active',employee_id:'actor',
  max_accuracy:100,max_speed:12,max_age_s:120,ambiguous_capture:false,location_code:'SYNTH'};
 const gate=(_req,_res,next)=>next();let registered=null,readQuery=null,rows=[{result:'gps_unverified',payload_json:{}}];
 vm.runInNewContext(block,{mapManagerBinding,recheckMapManager,validVisitCapture,surveyedDuringCleaning,offsiteDuringCleaning,Date:clock,app:{get:(route,middleware,handler)=>{registered={route,middleware,handler};}},requireOpsManagerAuth:gate,
  runReadOnlySql:async sql=>{readQuery=sql;return rows;},APP_VERSION:'synthetic-version',RELEASE_ID:'synthetic-release',console:{error(){}}});
 eq(registered.route,'/dashboard-api/work-session-alerts','same existing GET route');eq(registered.middleware,gate,'same owning manager gate');
 const response={set(k,v){this[k]=v;},status(code){this.code=code;return this;},json(value){this.value=value;return this;}};
 await registered.handler({memphisAuth:managerSession},response);eq(response.code,200,'actual handler source returns success');eq(readQuery,query,'actual handler executes exact inspected SQL');
 eq(response['Cache-Control'],'private, no-store','work alerts cannot be cached');
 eq(JSON.stringify(response.value.data),JSON.stringify(rows),'no row/status/location data fabricated');
 const currentTimes={started_at:'2026-10-09T12:00:00Z',scanned_at:'2026-10-09T12:01:01Z'};
 const legacyTimes={started_at:'1970-01-01T00:02:00Z',scanned_at:'1970-01-01T00:02:04Z'};
 rows=[{...currentTimes,...visit,result:'away',notes:'sensitive',latitude:11,payload_json:{...evidence,
  location_code:'SYNTH',observed_at:'2026-10-09T12:01:00Z',position:{timestamp:100,latitude:11},distance_m:789}},
  {...legacyTimes,result:'near',payload_json:{position:{timestamp:123456,longitude:22}}},
  {result:'gps_unverified',payload_json:{observed_at:{latitude:33},session_uuid:{latitude:33}}}];
 await registered.handler({memphisAuth:managerSession},response);
 eq(JSON.parse(JSON.stringify(response.value.data)),[
  {...currentTimes,session_uuid:'visit',client_session_id:'visit',session_status:'active',location_code:'SYNTH',
    result:'away',max_age_s:120,payload_json:{session_uuid:'visit',client_session_id:'visit',location_code:'SYNTH',observed_at:'2026-10-09T12:01:00Z'}},
  {...legacyTimes,result:'gps_unverified',payload_json:{observed_at:123456}},{result:'gps_unverified',payload_json:{}}],
  'advisories retain capture and identity only, including legacy times');
 const same={...currentTimes,...visit,result:'near',payload_json:{...evidence,observed_at:'2026-10-09T12:01:00Z'}};
 rows=[{...same,ambiguous_capture:false},{...same,ambiguous_capture:true},
   {...same,payload_json:{...evidence,observed_at:'2026-02-30T12:00:00Z'}}];
 await registered.handler({memphisAuth:managerSession},response);
 eq(response.code,200,'a malformed timestamp stays local to its visit');
 eq(JSON.stringify(response.value.data.map(row=>row.result)),JSON.stringify(['near','gps_unverified','gps_unverified']),
   'the unaffected visit stays visible while unknown or conflicting chronology stays uncertain');
 rows=[];await registered.handler({memphisAuth:managerSession},response);eq(response.code,200,'a verified empty list is valid');
 eq(JSON.stringify(response.value.data),'[]','no active work is different from an unavailable read');
 for(rows of [null,undefined,{},[null],[[]],[{}]]){
  await registered.handler({memphisAuth:managerSession},response);
  eq(response.code,500,'missing and malformed data cannot appear as current GPS');
  eq(response.value.ok,false,'unavailable work has no successful response');
  eq(Object.hasOwn(response.value,'data'),false,'no partial or empty response on reader failure');
 }
 registered=null;vm.runInNewContext(block,{mapManagerBinding,recheckMapManager,validVisitCapture,surveyedDuringCleaning,offsiteDuringCleaning,Date:clock,app:{get:(_route,_gate,handler)=>{registered=handler;}},requireOpsManagerAuth:gate,
  runReadOnlySql:async()=>{throw Error('synthetic unavailable reader');},APP_VERSION:'synthetic-version',RELEASE_ID:'synthetic-release',console:{error(){}}});
 await registered({memphisAuth:managerSession},response);eq(response.code,500,'existing failure behavior remains closed');eq(response.value.ok,false,'reader failure is not current position');
 eq(JSON.stringify(response.value).includes('synthetic unavailable reader'),false,'no private reader diagnostics in a manager response');
 const adapter=source.match(/^async function runReadOnlySql\(sql,[\s\S]*?^\}/m)?.[0];
 let envelope;
 const realReader=Function('runSupabaseReadOnlySql','"use strict"; return ('+adapter+')')(async args=>{
   assert.equal(args.sql,query);return envelope;
 });
 vm.runInNewContext(block,{mapManagerBinding,recheckMapManager,validVisitCapture,surveyedDuringCleaning,offsiteDuringCleaning,Date:clock,app:{get:(_route,_gate,handler)=>{registered=handler;}},requireOpsManagerAuth:gate,
  runReadOnlySql:realReader,APP_VERSION:'synthetic-version',RELEASE_ID:'synthetic-release',console:{error(){}}});
 const clean={ok:true,rows:[{result:'gps_unverified',payload_json:{}}],rowCount:1,originalRowCount:1,
  row_limit_truncated:false,response_truncated:false,omitted_oversized_rows:0};
 for(const change of [{ok:false},{ok:undefined},{response_truncated:true},{row_limit_truncated:true},
    {omitted_oversized_rows:1},{originalRowCount:2},{rowCount:0,originalRowCount:0},
    {row_limit_truncated:undefined},{response_truncated:undefined},{omitted_oversized_rows:undefined}]){
  envelope={...clean,...change};await registered({memphisAuth:managerSession},response);
  eq(response.code,500,'truncated or incomplete active-work result');
  eq(Object.hasOwn(response.value,'data'),false,'no false current observations');
 }
 envelope=clean;await registered({memphisAuth:managerSession},response);
 eq(response.code,200,'a complete result recovers after a failed read');
 eq(response.value.data.length,1,'the recovered observation is present');
 return{status:'PASS',checks,actual_handler_body:true,synthetic_reader:true,actual_SQL:false,manager_login_proof:false,geographic_alignment:false,production:false,phone:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)console.log(JSON.stringify(await runWorkSessionGpsOrderSourceTests()));

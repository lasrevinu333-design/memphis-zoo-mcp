import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {writeSync} from 'node:fs';
import {createScheduleRouter} from '../src/schedule-api.js';

// Actual Express parser handler; synthetic request/response/auth/data ports.
// This makes no socket, database, AI-provider or genuine authentication claim.
if (!process.argv.includes('--timezone-child')) {
  const results=[];
  for (const timezone of ['UTC','America/Chicago','Pacific/Kiritimati']) {
    const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--timezone-child'],{
      env:{PATH:process.env.PATH,TZ:timezone},encoding:'utf8',timeout:15000,
    });
    results.push({timezone,status:child.status,output:child.stdout.trim(),error:child.stderr.trim()});
  }
  writeSync(1,JSON.stringify({scope:'Express parser handler with synthetic ports; no HTTP/database/provider',results})+'\n');
  assert.ok(results.every(r=>r.status===0),'Civil PTO dates must remain exact in every server timezone');
} else {
  const unexpected=async()=>{throw Error('No database or mutation port should be used by report parsing');};
  const router=createScheduleRouter({runReadOnlySql:unexpected,runRpc:unexpected,runCommand:unexpected,
    buildHealthPayload:()=>({ok:true}),requireAdminApiAuth:(_q,_s,next)=>next(),
    requireOpsManagerAuth:(_q,_s,next)=>next(),requireDeviceAccess:(_q,_s,next)=>next(),
    appVersion:'synthetic',releaseId:'synthetic',contractVersion:'synthetic'});
  const route=router.stack.find(layer=>layer.route?.path==='/pto/parse-report').route;
  assert.equal(route.methods.post,true);
  const handler=route.stack.at(-1).handle;
  const failures=[],checks=[];
    const cases=[
      {name:'single civil date',text:'July 30, 2026 Thursday Smith, Amy Approved',dates:[['2026-07-30','2026-07-30']]},
      {name:'consecutive civil dates',text:'July 30, 2026 Thursday Smith, Amy Approved\nJuly 31, 2026 Friday Smith, Amy Approved',dates:[['2026-07-30','2026-07-31']]},
      {name:'valid leap day',text:'February 29, 2028 Tuesday Smith, Amy Approved',dates:[['2028-02-29','2028-02-29']]},
      {name:'invalid February day',text:'February 30, 2026 Monday Smith, Amy Approved',refused:true},
      {name:'invalid April day',text:'April 31, 2026 Friday Smith, Amy Approved',refused:true},
      {name:'unapproved rows',text:'July 30, 2026 Thursday Smith, Amy Submitted',dates:[]},
      {name:'conflicting rows',text:'July 30, 2026 Thursday Smith, Amy Approved\nJuly 30, 2026 Thursday Smith, Amy Cancelled',dates:[]},
    ];
    for(const c of cases) {
      const response={statusCode:null,body:null,status(value){this.statusCode=value;return this;},json(value){this.body=value;return this;}};
      await handler({body:{report_text:c.text}},response);
      const body=response.body;
      try {
        assert.equal(response.statusCode,c.refused?400:200);
        if(!c.refused)assert.deepEqual(body.data.rows.map(r=>[r.start_date,r.end_date]),c.dates);
        checks.push(c.name);
      }catch(error){failures.push({name:c.name,status:response.statusCode,body,message:error.message});}
    }
  const id=n=>'d0000000-0000-4000-8000-'+String(n).padStart(12,'0');
  const roster=['Amy Smith','Amy Smith','Chris West','CoverAll 1'].map((display_name,i)=>({
    employee_id:id(i+1),display_name,active:true,absence_eligible:i!==3
  }));
  const writes=[];
  let readRoster=roster,receipt={ok:true},ptoRows=[];
  const importer=createScheduleRouter({
    runReadOnlySql: async(sql,options)=>{
      if(sql.includes('to_regclass'))return [{exists:true}];
      const input=sql.includes('employee_planned_time_off')?ptoRows:readRoster;
      if(input==='truncated'&&options?.requireComplete===true)throw Error('raw partial source');
      return input==='truncated'?roster.slice(0,1):input;
    },runRpc:unexpected,
    runCommand: async(name,payload)=>{assert.equal(name,'pto_import');writes.push(payload);return receipt;},
    buildHealthPayload:()=>({ok:true}),requireAdminApiAuth:(_req,_res,next)=>next(),
  });
  const handlerFor=path=>importer.stack.find(layer=>layer.route?.path===path).route.stack.at(-1).handle;
  const respond=()=>({status(n){this.code=n;return this;},json(value){this.value=value;},setHeader(name,value){this.cache=value;}});
  const good={employee_name:'Chris West',service_date:'2026-07-30'};
  const verify=async(label,rows,code,expectedId=null,expectedError=null)=>{
    const res=respond(),before=writes.length;
    await handlerFor('/pto/import')({body:{rows}},res);
    try{
      assert.equal(res.code,code);
      assert.equal(writes.length,before+(expectedId?1:0));
      if(expectedId)assert.equal(writes.at(-1).rows[0].employee_id,expectedId);
      if(expectedError)assert.match(res.value.error,expectedError);
      if(code!==200)assert.equal(res.value.data,undefined);
      checks.push(label);
    }catch(error){failures.push({label,code:res.code,writes:writes.length-before,message:error.message});}
  };
  for(const name of ['Amy Smith','A Smith'])await verify('ambiguous '+name,[{...good,employee_name:name}],400,null,/More than one active employee/);
  await verify('explicit second employee',[{...good,employee_name:'Amy Smith',employee_id:id(2)}],200,id(2));
  await verify('unique employee',[good],200,id(3));
  await verify('unique report format',[{...good,employee_name:'West, Chris'}],200,id(3));
  await verify('stale ID never transfers to a namesake',[{...good,employee_id:id(9)}],400);
  await verify('no partial submission',[good,{...good,employee_id:id(9)}],400);
  await verify('no absence for a relief slot',[{...good,employee_name:'CoverAll 1',employee_id:id(4)}],400);
  await verify('no rollover on direct input',[{...good,service_date:'2026-02-29'}],400);
  await verify('reversed PTO range',[{...good,end_date:'2026-07-29'}],400);
  for(const source of [null,'truncated',[roster[0],roster[0]]]){
    readRoster=source;
    await verify('incomplete roster '+String(source),[{...good,employee_name:'Amy Smith'}],503);
  }
  readRoster=roster;
  for(const result of [null,{ok:false}]) {
    receipt=result;await verify('unconfirmed import '+JSON.stringify(result),[good],503,id(3),/confirm/i);
  }
  const record={id:id(5),employee_id:id(3),employee_name:'Chris West',start_date:'2026-07-29',end_date:'2026-08-01',
    active:true,source_table:'employee_planned_time_off',pto_type:'PTO'};
  for(const [label,input,code] of [['confirmed empty',[],200],['overlap',[record],200],
      ['source missing',null,503],['source truncated','truncated',503],['invalid record',[{}],503],
      ['duplicate record',[record,record],503],['out of range',[{...record,end_date:'2026-07-29'}],503]]){
    ptoRows=input;const res=respond();
    await handlerFor('/pto')({query:{service_date:good.service_date}},res);
    try{
      assert.equal(res.code,code);
      if(code===200)assert.deepEqual(res.value.data.rows,input);
      else assert.equal(res.value.data,undefined);
      assert.equal(res.cache,'private, no-store');
      checks.push('PTO list '+label);
    }catch(error){failures.push({label,code:res.code,message:error.message});}
  }
  writeSync(1,JSON.stringify({timezone:process.env.TZ,checks,failures,sqlExecuted:false,providerCalled:false})+'\n');
  assert.equal(failures.length,0);
}

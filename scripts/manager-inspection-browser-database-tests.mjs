// Run with the matching Pages and Scheduler checkouts. All browser
// requests terminate on loopback. This fixture has its own database, cookies and jobs.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHmac } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmdirSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import express from 'express';
import pg from 'pg';
import { createCustodialLeadershipRemoteVerifier } from '../src/auth/custodial-leadership-runtime.js';
import { createCustodialLeadershipRecordBridge } from '../src/auth/custodial-leadership-record-operation.mjs';
import { makeOpsAccessMiddleware } from '../src/auth/shared-access-auth.js';
import { CUSTODIAL_LEADERSHIP_COOKIE_NAMES as cookies } from '../src/custodial-leadership-pin.js';
import { createInspectionFeedbackHandler } from '../src/manager-inspection-feedback.js';
import { inspectionCallerReadinessSql } from '../src/current429-rpc-readiness.js';
import { installManagerInspectionRoutes } from '../src/manager-inspection-routes.mjs';
import { productionBackupAllowedDataSchemas } from './production-backup-pg-dump-command.mjs';
import { createGeneralJsonMiddleware } from '../src/request-json-parser.js';

assert.ok([4, 5].includes(process.argv.length), 'Pass Pages, Scheduler and optionally the Android source checkout');
const scheduler = resolve(process.argv[3]);
const { createCustodialLeadershipControlPlane } = await import(pathToFileURL(join(scheduler,'src/auth/custodial-leadership-runtime.js')));
const pages = resolve(process.argv[2]);
assert.ok(existsSync(join(pages, 'manager-inspections.html')));
const { chromium } = createRequire(join(pages, 'package.json'))('playwright');
const image = 'sha256:28f0e16a019e648089fc1a6d333549a55548f6019c15ae4bd7cd58b989027518';
const database = 'inspection_fixture_browser';
const container = 'mz_inspection_browser_' + randomUUID();
const sock = mkdtempSync(join(tmpdir(), 'inspection-sock-'));
const docker = args => execFileSync('docker', ['--host','unix:///var/run/docker.sock',...args], { encoding: 'utf8', timeout: 60000, stdio: ['ignore','pipe','pipe'] });
const origin = 'https://lasrevinu333-design.github.io';
const serviceOrigin = 'https://memphis-zoo-mcp.onrender.com';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const browserCookie = randomBytes(32).toString('base64url');
const registrationCookie = randomBytes(32).toString('base64url');
const env = { NODE_ENV: 'test', CUSTODIAL_LEADERSHIP_PIN_ENABLED: 'true',
  CUSTODIAL_LEADERSHIP_ALLOW_LOOPBACK_TEST: 'true', OPS_MANAGER_SESSION_SECRET: randomBytes(32).toString('hex'),
  CUSTODIAL_LEADERSHIP_PIN_PEPPER: randomBytes(32).toString('hex') };
const hash = (domain, value) => createHmac('sha256', env.CUSTODIAL_LEADERSHIP_PIN_PEPPER).update(domain+'\0'+value).digest('hex');
const row = { browserId: id(13), registrationId: id(12), csrfBinding: hash('leadership-browser-v1',browserCookie),
  credentialExpiresAt: new Date(Date.now()+3600_000).toISOString(), claimedAccount: {accountId: id(2),displayName:'Eric Operle',contact:null},
  cohort: {principalId:id(3),policyVersion:1,securityEpoch:1,permissions:['custodialManagementAdmin']} };
const store = { async execute(action, input) {
  if (action === 'session') assert.deepEqual(input, {browser_hash: row.csrfBinding, token_hash: hash('leadership-registration-v1', registrationCookie)});
  else {
    assert.equal(action, 'credential_readback');
    assert.deepEqual(input, {registration_id: id(12), cohort_principal_id:id(3), browser_id:id(13)});
  }
  return structuredClone(row);
}};
const servers = [];
async function listen(app) {
  const server = await new Promise((resolve,reject) => {
    const listening = app.listen(0,'127.0.0.1',()=>resolve(listening)); listening.once('error',reject);
  });
  servers.push(server);
  return 'http://127.0.0.1:'+server.address().port;
}
let owned=false, browser, pool;
try {
  chmodSync(sock, 0o777);
  docker(['run','-d','--rm','--network','none','--name',container,'--tmpfs','/var/lib/postgresql/data:rw,size=512m',
    '--mount','type=bind,source='+sock+',destination=/test-socket','-e','POSTGRES_PASSWORD=postgres',image,
    '-c','unix_socket_directories=/var/run/postgresql,/test-socket']);
  owned=true;
  const config = { host:sock, database:'postgres', user:'supabase_admin', password:'postgres', connectionTimeoutMillis:1200 };
  let ready=0;
  for (let i=0;i<80&&ready<3;i++) {
    const client=new pg.Client(config);
    try {
      assert.equal(docker(['inspect','--format','{{.State.Health.Status}}',container]).trim(),'healthy');
      await client.connect(); await client.query('select 1'); ready++;
    } catch { ready=0; }
    finally { await client.end().catch(()=>{}); }
    if(ready<3)await wait(500);
  }
  assert.equal(ready,3,'disposable postgres socket ready');
  docker(['exec',container,'createdb','-U','supabase_admin',database]);
  const bootstrap=Buffer.concat([
    execFileSync(process.execPath,['scripts/manager-inspection-database-tests.mjs','--print-bootstrap'],{maxBuffer:16*1024*1024}),
    execFileSync(process.execPath,['scripts/manager-inspection-feedback-tests.mjs','--print-browser-bootstrap'],{maxBuffer:16*1024*1024}),
  ]);
  execFileSync('docker',['--host','unix:///var/run/docker.sock','exec','-i',container,'psql','-X','-v','ON_ERROR_STOP=1','-U','supabase_admin','-d',database],
    {input:bootstrap,stdio:['pipe','pipe','pipe'],maxBuffer:16*1024*1024});
  pool=new pg.Pool({...config,database});
  const probe = await pool.connect();
  try {
    const ready = async () => (await probe.query('select ' + inspectionCallerReadinessSql + ' as ready', ['EXECUTE'])).rows[0].ready;
    assert.equal(await ready(), true, 'Both inspection migrations expose their required callers');
    await probe.query('begin');
    try {
      await probe.query('revoke execute on function public.custodial_inspection_feedback_job_v1(uuid,uuid,text) from service_role');
      assert.equal(await ready(), false, 'Missing feedback worker permission keeps the release unready');
    } finally {
      await probe.query('rollback');
    }
    assert.equal(await ready(), true);
  } finally {
    probe.release();
  }
  // Model only the existing enrollment persistence and transaction binding, using
  // the same fixture manager and browser as the database tests. The inspection
  // functions, signed-session verification, private bridge and HTTP routes run unmodified.
  await pool.query(`create function public.static_weekly_leadership_bind_verified_request(cred uuid, device uuid, principal uuid, req uuid)
    returns jsonb language plpgsql as $$
    begin
      if (cred,device,principal) is distinct from (public.fixture_inspection_id(12),public.fixture_inspection_id(13),public.fixture_inspection_id(3)) then
        raise insufficient_privilege; end if;
      perform set_config('fixture.inspection_bound','yes',true);
      return jsonb_build_object('actor_kind','CUSTODIAL_LEADERSHIP_COHORT','owner',false,'custodialManagementAdmin',true,
        'manager_id',principal,'credential_id',cred,'device_id',device,'policy_version',1,'claimed_account_id',public.fixture_inspection_id(2),
        'request_id',req,'identity_assurance','SELF_ASSERTED_NAME','individual_identity_verified',false);
    end $$`);
  const cp = createCustodialLeadershipControlPlane({env,store,database:pool});
  const internal=express(); internal.set('trust proxy','loopback'); internal.use(cp.router); env.STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL=await listen(internal);
  const app=express();
  app.use(createGeneralJsonMiddleware());
  installManagerInspectionRoutes(app,{requireInspectionManager:makeOpsAccessMiddleware({env,trustedDeviceStore:{},
    requiredPermission:'record_inspections', leadershipVerifier:createCustodialLeadershipRemoteVerifier({env})}),
    leadershipRecordBridge:createCustodialLeadershipRecordBridge({env}),runRpc(){throw Error('Unexpected named fallback');}});
  app.use('/Engine',express.static(pages));
  const local=await listen(app);
  browser=await chromium.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),headless:true});
  const page=await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors=[]; page.on('pageerror',error=>errors.push(error.message));
  const calls=[];
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(![origin,serviceOrigin].includes(url.origin)){await route.abort();return;}
    const session=url.origin===serviceOrigin&&url.pathname==='/custodial-leadership-api/session';
    const dest=(session?env.STATIC_WEEKLY_CONTROL_PLANE_PUBLIC_URL:local)+url.pathname+url.search;
    const headers=await req.allHeaders(); delete headers.host; delete headers['content-length'];
    if(url.origin===serviceOrigin)headers.origin=origin;
    if(session){
      headers['x-forwarded-proto']='https';
      headers.cookie=cookies.browser+'='+browserCookie+'; '+cookies.registration+'='+registrationCookie;
    }
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers:{
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true',
      'Access-Control-Allow-Headers':headers['access-control-request-headers']||'','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}});
    const res=await fetch(dest,{method:req.method(),headers,body:req.postDataBuffer()??undefined});
    calls.push([req.method(),url.pathname,res.status]);
    await route.fulfill({status:res.status,body:Buffer.from(await res.arrayBuffer()),headers:{
      'Content-Type':res.headers.get('content-type')||'application/octet-stream',
      'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Credentials':'true','Cache-Control':'no-store'}});
  });
  try {
    await page.goto(origin+'/Engine/manager-inspections.html?from=map&location_id='+id(21));
    await page.locator('#ratings fieldset').first().waitFor();
    assert.equal(await page.locator('#inspector').inputValue(),id(2));
    const groups=page.locator('#ratings fieldset');
    assert.deepEqual(await groups.locator('legend').allTextContents(),['Empty trash','Clean mirrors and sinks','Hand-cleaned the display edge']);
    assert.match(await page.locator('#cleaning').innerText(),/Cleaner A/);
    assert.match(await page.locator('#cleaning').innerText(),/Checker B/);
    await groups.nth(0).locator('[value=met]').check();
    await groups.nth(1).locator('[value=needs_attention]').check();
    await groups.nth(1).locator('[data-field=note]').fill('Fixture marks on glass');
    await groups.nth(1).locator('[data-field=improvement]').fill('Wipe the mirror edge');
    await groups.nth(2).locator('[value=unverified]').check();
    await groups.nth(2).locator('[data-field=note]').fill('Exhibit edge was occupied');
    assert.equal(await page.locator('#location-score').inputValue(),'');
    await page.locator('#preview').click();
    assert.equal(calls.filter(call=>call[1].endsWith('/preview')).length,0);
    await page.locator('#location-score').selectOption('8');
    await page.locator('#preview').click(); await page.locator('#review').waitFor();
    const preview=await page.locator('#preview-details').innerText();
    for(const expected of ['8/10','Cleaner A','Wipe the mirror edge'])assert.ok(preview.includes(expected),preview);
    assert.equal((await pool.query('select count(*)::integer as n from custodial_leadership_private.manager_inspection_results')).rows[0].n,0);
    await page.locator('#submit').click(); await page.locator('#receipt').waitFor();
    const saved=await page.locator('#saved').innerText();
    assert.ok(saved.includes('8/10'));
    const rows=await pool.query(`select r.id,r.employee_id,r.inspector_id,r.score,r.message,j.source_id,j.status from custodial_leadership_private.manager_inspection_results r
      join public.operational_notification_jobs j on j.source_id=r.id where j.job_type='manager_inspection_feedback_v1'`);
    assert.equal(rows.rowCount,1);const record=rows.rows[0];
    assert.equal(record.score,8); assert.ok(record.message.includes('8/10')); assert.equal(record.employee_id,id(31)); assert.equal(record.inspector_id,id(2));
    assert.ok(saved.includes(record.id));assert.ok(preview.includes(record.message));assert.ok(saved.includes(record.message));
    const claimed=await pool.query("select to_jsonb(j) as job from public.claim_operational_notification_jobs_v2('fixture',1,120,false) j");
    const job=claimed.rows[0].job;
    assert.equal(job.job_key,'manager-inspection-feedback:'+record.id);
    const deliver=createInspectionFeedbackHandler({backendSecret:()=> 'fixture-inspection-secret',runRpc:async(name,args)=>{
      assert.equal(name,'custodial_inspection_feedback_job_v1');
      const result=await pool.query('select public.custodial_inspection_feedback_job_v1($1,$2,$3) as receipt',
        [args.p_job_id,args.p_lease_token,args.p_backend_execution_secret]);
      return result.rows[0].receipt;
    }});
    const receipt=await deliver(job,{assertActive(){}});
    assert.deepEqual(await deliver(job,{assertActive(){}}),receipt);
    const dm=await pool.query('select m.body,m.sender_user_id,r.user_id from public.msg_messages m join public.msg_receipts r on r.message_id=m.id where m.id=$1',[receipt.message_id]);
    assert.deepEqual(dm.rows,[{body:record.message,sender_user_id:id(1032),user_id:id(1031)}]);
    const push=await pool.query("select payload_json from public.operational_notification_jobs where job_type='employee_native_push' and source_id=$1",[receipt.message_id]);
    assert.equal(push.rowCount,1);
    assert.ok(JSON.stringify(push.rows).includes('You have a new message from Memphis.'));
    assert.ok(!JSON.stringify(push.rows).includes('Wipe the mirror edge'));
    if (process.argv[4]) {
      const { verifyEmployeeFeedbackDisplay } = await import('./fixtures/manager-inspections/employee-display.mjs');
      await verifyEmployeeFeedbackDisplay({ browser, pool, android:resolve(process.argv[4]), push:push.rows[0].payload_json,
        messageId:receipt.message_id, employeeId:record.employee_id, expectedBody:record.message });
    }
    await pool.query('select public.finish_operational_notification_job($1,$2,true,null,30)',[job.job_id,job.lease_token]);
    const lookup=await page.evaluate(async ({key,base})=>{
      const headers=await window.MemphisAuth.opsManagerAuthHeaders();
      const r=await fetch(base+'/dashboard-api/manager-inspections/receipt?request_id='+key,{headers});
      return r.json();
    },{key:record.id,base:serviceOrigin});
    assert.equal(lookup.data.delivery_status,'sent_to_messenger');
    await page.locator('#another').click(); await page.locator('#history').getByText('8/10',{exact:false}).first().waitFor();
    await page.locator('#area').selectOption('exhibit'); await page.locator('#location').selectOption(id(22));
    await page.getByRole('group',{name:'Full cleaning services'}).waitFor();
    assert.equal(await page.locator('#location-score').inputValue(),'');
    await page.locator('#location-score').selectOption('4');
    await page.getByRole('group',{name:'Full cleaning services'}).locator('[value=met]').check();
    await page.locator('#preview').click(); await page.locator('#review').waitFor();
    assert.ok((await page.locator('#preview-details').innerText()).includes('4/10'));
    await page.locator('#submit').click(); await page.locator('#receipt').waitFor();
    assert.ok((await page.locator('#saved').innerText()).includes('4/10'));
    await page.locator('#another').click(); await page.locator('#workspace').waitFor();
    await page.locator('#area').selectOption('restroom'); await page.locator('#location').selectOption(id(23));
    await page.getByRole('heading',{name:'Location observation',exact:true}).waitFor();
    assert.equal(await page.locator('#location-score').inputValue(),'');
    await page.locator('#location-score').selectOption('9');
    await page.locator('#location-note').fill('Fixture room condition only');
    await page.locator('#preview').click(); await page.locator('#review').waitFor();
    assert.match(await page.locator('#preview-details').innerText(),/No employee message/);
    await page.locator('#submit').click(); await page.locator('#receipt').waitFor();
    assert.ok((await page.locator('#saved').innerText()).includes('9/10'));
    const checked=await pool.query("select count(*)::int as total,count(employee_id)::int as employee,count(score)::int as scored from custodial_leadership_private.manager_inspection_results");
    assert.deepEqual(checked.rows,[{total:3,employee:2,scored:3}]);
    const jobs=await pool.query("select count(*)::int as n from public.operational_notification_jobs where job_type='manager_inspection_feedback_v1'");
    assert.equal(jobs.rows[0].n,2);
    await page.goto(origin+'/Engine/operational-insights.html');
    await page.locator('#tab-inspections').click();
    const details=page.locator('[data-inspection-detail]');
    await details.first().waitFor();
    const rowCount=await details.count();assert.ok(rowCount>=3);
    for(let remaining=rowCount;remaining>0;remaining--){
      assert.equal(await details.count(),remaining);await details.first().click();
      await page.waitForFunction(n=>document.querySelectorAll('[data-inspection-detail]').length===n,remaining-1);
    }
    const summary=await page.locator('#inspection-summary').innerText();
    assert.ok(!/average|mean|out of 10|\/10|%/i.test(summary),summary);
    const history=await page.locator('#inspections-list').textContent();
    for (const expected of ['8/10','4/10','9/10','Wipe the mirror edge']) assert.ok(history.includes(expected),history);
    assert.ok(history.includes('Sent to Messenger'),history);
    assert.ok(history.includes('Fixture room condition only'),history);
    const schema='custodial_leadership_private';
    assert.ok(productionBackupAllowedDataSchemas.includes(schema));
    const capture=docker(['exec',container,'pg_dump','--data-only','--no-owner','-U','supabase_admin','-d',database,
      '-t',schema+'.manager_inspection_results','-t',schema+'.manager_inspection_messenger_receipts']);
    assert.ok(capture.includes(record.id) && capture.includes(receipt.message_id) && capture.includes('Fixture room condition only'));
    assert.deepEqual(errors,[]);
    console.log('PASS Chromium Pages → signed manager session → manager API → private control plane → PostgreSQL. One manager-selected score per location. Restroom 8/10, exhibit 4/10, unattributed location 9/10. Exact 8/10 private feedback, one message after retry, generic native push, per-location history and count-only global Insights.');
  } catch(error) {
    console.error('Local route outcomes:',JSON.stringify(calls),'Page status:',await page.locator('#status').textContent().catch(()=>'unavailable'));
    throw error;
  }
} finally {
  await browser?.close();
  for(const server of servers.reverse())await new Promise(resolve=>server.close(resolve));
  await pool?.end();
  if(owned)docker(['rm','-f',container]);
  for(const file of readdirSync(sock)){assert.ok(['.s.PGSQL.5432','.s.PGSQL.5432.lock'].includes(file));unlinkSync(join(sock,file));}
  rmdirSync(sock);
}

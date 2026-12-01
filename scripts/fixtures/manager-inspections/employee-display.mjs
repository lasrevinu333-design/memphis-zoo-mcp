import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import {createMessagingRouter} from '../../../src/messaging-api.js';

// Exercise the shipped employee bundle with a local transport fixture. Its input
// comes from the message and recipient receipt written by the real SQL worker.
export async function verifyEmployeeFeedbackDisplay({ browser, pool, android, push, messageId, employeeId, expectedBody }) {
  const result = await pool.query(`
    select m.id, m.thread_id, m.sender_user_id, sender.display_name as sender_display_name,
           sender.role as sender_role, m.body, m.metadata_json, m.message_type, m.sent_at,
           m.created_at, m.updated_at, m.is_deleted, recipient.id as recipient_id,
           recipient.display_name as recipient_name, t.title as thread_title, t.thread_type
    from public.msg_messages m
    join public.msg_users sender on sender.id = m.sender_user_id
    join public.msg_receipts r on r.message_id = m.id
    join public.msg_users recipient on recipient.id = r.user_id and recipient.employee_id = $2
    join public.msg_threads t on t.id = m.thread_id and t.is_active
    join public.msg_thread_participants member on member.thread_id = t.id
      and member.user_id = recipient.id and member.left_at is null
    where m.id = $1 and m.is_deleted = false`, [messageId, employeeId]);
  assert.equal(result.rowCount, 1);
  const { recipient_id, recipient_name, thread_title, thread_type, ...message } = result.rows[0];
  assert.equal(message.sender_role, 'bot');
  assert.equal(message.body, expectedBody);
  const device = push.device_identifier;
  assert.ok(device);
  assert.equal(push.employee_id, employeeId);
  assert.equal(push.data_json.message_id, messageId);
  assert.equal(push.data_json.thread_id, message.thread_id);
  assert.equal(push.data_json.route, 'messages.html?hub=employee&thread_id='+message.thread_id);
  assert.equal(push.body, 'You have a new message from Memphis.');
  const identity = { msg_user_id:recipient_id, user_id:recipient_id, employee_id:employeeId, display_name:recipient_name,
    role:'employee', identity_source:'device_assignment', canonical_device_id:device };
  const thread = { thread_id:message.thread_id, thread_title, thread_type, viewer_can_send:true, unread_count:1,
    last_message_body:message.body, last_message_at:message.sent_at, last_sender_name:message.sender_display_name };
  // Use both real Messenger read modes against the rows the worker wrote.
  // Only the synthetic principal resolver is supplied by this fixture.
  const managerId='fb000000-0000-4000-8000-000000000001';
  let principal=managerId;
  const endpoint=express();
  endpoint.use(createMessagingRouter({
    requireDeviceAccess(req,_res,next){req.memphisAuth={manager_id:managerId,device_id:'fixture-reader',roles:['OPS_MANAGER']};next();},
    runRpc:async name=>{assert.equal(name,'msg_ensure_ops_manager_user');return {msg_user_id:principal};},
    runReadOnlySql:async sql=>(await pool.query(sql)).rows,
  }));
  const server=await new Promise(resolve=>{const running=endpoint.listen(0,'127.0.0.1',()=>resolve(running));});
  try{
    const base='http://127.0.0.1:'+server.address().port;
    async function read(path){
      const res=await fetch(base+path);const body=await res.json();assert.equal(res.status,200,JSON.stringify(body));return body.data;
    }
    const messages='/thread/'+message.thread_id+'/messages', updates='/thread/'+message.thread_id+'/updates?after=2000-01-01&after_id='+managerId+'&wait_ms=1';
    for(const member of [false,true]){
      principal=member?recipient_id:managerId;
      const list=(await read('/threads')).find(row=>row.thread_id===message.thread_id);
      assert.ok(list);assert.notEqual(list.last_message_body,expectedBody);
      if(member)assert.equal(list.last_message_body,'You have a new Memphis message.');
      else assert.notEqual(list.last_message_id,message.id);
      for(const path of [messages,updates]){
        const recorded=(await read(path)).find(row=>row.id===message.id);
        if(member)assert.equal(recorded?.body,expectedBody);else assert.equal(recorded,undefined);
      }
    }
  }finally{await new Promise(resolve=>server.close(resolve));}
  const context = await browser.newContext({ viewport:{width:390,height:844}, serviceWorkers:'block' });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const url = new URL(push.data_json.route, 'https://inspection-display.invalid/').href;
    await context.route('**/*', route => route.request().url() === url
      ? route.fulfill({ contentType:'text/html', body:'<!DOCTYPE html><html><head></head><body><div id="chatscope-root"></div></body></html>' })
      : route.abort());
    await page.goto(url);
    await page.evaluate(({ identity, thread, message, device }) => {
      window.displayRequests = [];
      localStorage.setItem('mz_scan_device_id', device);
      window.MemphisMobile = {
        ready:Promise.resolve(), deviceId:()=>device, authoritativeDeviceId:async()=>device, employeeDeviceAuthority:true,
        async requestEnvelope(path, { method, signal }) {
          const url = new URL(path, location.origin);
          const route = url.pathname.replace(/^\/messaging-api\//, '');
          window.displayRequests.push({route, method});
          const reply = data => ({ ok:true, data, meta:{} });
          if (method === 'GET') {
            if (route === 'me/by-device' && url.searchParams.get('device_id') === device) return reply(identity);
            if (url.searchParams.get('user_id') !== identity.msg_user_id || url.searchParams.get('device_id') !== device)
              throw new Error('Employee display read requested for a different identity');
            if (route === 'users') return reply([]);
            if (route === 'threads') return reply([thread]);
            if (route === 'thread/'+thread.thread_id+'/messages') return reply([message]);
            if (route === 'threads/updates' || route === 'thread/'+thread.thread_id+'/updates') {
              if (url.searchParams.get('latest') === '1') return reply([]);
              return new Promise((_,reject) => signal.addEventListener('abort',()=>reject(new DOMException('Closed','AbortError')),{once:true}));
            }
          }
          if (method === 'POST' && route === 'thread/'+thread.thread_id+'/read') return reply(1);
          throw new Error('Unexpected employee display request '+method+' '+route);
        },
      };
    }, {identity,thread,message,device});
    for (const name of ['memphis-ui.css','chatscope-messenger.css','chatscope-mobile-overrides.css']) {
      await page.addStyleTag({content:readFileSync(resolve(android,name),'utf8')});
    }
    await page.addScriptTag({content:readFileSync(resolve(android,'chatscope-messenger.js'),'utf8')});
    const bubble = page.locator('.cs-message--incoming .cs-message__content');
    try {
      await bubble.waitFor({state:'visible',timeout:12000});
      assert.equal(await bubble.count(), 1);
      assert.equal(await bubble.textContent(), expectedBody);
      assert.match(await page.locator('.cs-message--incoming .cs-message__sender-name').innerText(), /Memphis/);
      const requests = await page.evaluate(()=>window.displayRequests);
      assert.ok(requests.some(r=>r.method==='GET' && r.route==='thread/'+thread.thread_id+'/messages'));
      assert.deepEqual(requests.filter(r=>r.method!=='GET' && r.route!=='thread/'+thread.thread_id+'/read'), []);
      assert.deepEqual(errors, []);
    } catch (error) {
      console.error('Employee display fixture', await page.locator('body').innerText(), await page.evaluate(()=>window.displayRequests), errors);
      throw error;
    }
    console.log('PASS employee Messenger bundle opened the notification thread and displayed the single incoming Memphis message exactly as previewed.');
  } finally {
    await context.close();
  }
}

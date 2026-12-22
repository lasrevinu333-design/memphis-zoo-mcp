import {publicScheduleTables} from '../schedule-stage-records.mjs';
import {fixtureObservation,checkCatalogCases} from './release-catalog-cases.mjs';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {regularWeekDataTables} from '../regular-week-preservation.mjs';
const tables=regularWeekDataTables();
const empty='e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const dayRecords=[
  'coverage_templates','coverall_assignment_links','daily_absence_overrides',
  'daily_schedule_assignments','daily_work_roster','employee_aliases',
  'employee_planned_time_off','employee_pto','employee_shift_templates',
  'location_group_memberships','location_group_workload_settings','location_groups',
  'locations','schedule_generation_runs'
];
export function fixtureRecords(count){
  const snapshot=[];
  function add(name,fields,rows=0){
    const metadata=name.startsWith('custodial_coverall.')?{tableOwner:'postgres'}:{};
    snapshot.push({name,fields,...metadata,rows,unlinked:true,digest:rows?'1'.repeat(64):empty});
  }
  for(const name of publicScheduleTables){
    const fields=[['id','uuid']];
    if(name==='weekly_schedule_exception_commands')fields.push(['exception_type','text']);
    if(name==='weekly_schedule_compiled_projections')fields.push(['projection_envelope','jsonb']);
    if(name==='employee_pto'||name==='employee_planned_time_off')fields.push(['end_date','date']);
    if(name==='daily_absence_overrides')fields.push(['absence_date','date']);
    add('public.'+name,fields,1);
  }
  for(const name of ['public.sessions','public.completion_responses','public.devices',
    'public.custodial_offline_reconciliation_outbox','custodial_employment.local_retained_enrollments_v1',
    'custodial_leadership_private.manager_inspection_results']){
    add(name,[['id','uuid'],['record','text']],1);
  }
  add('public.custodial_release_authority_restore_inventory',[['inventory_id','uuid'],['definition_sql','text']],count===438?1:19);
  if(count>438)snapshot.at(-1).digest='2'.repeat(64);
  for(const t of tables){
    const binding=t.table_name==='manual_application_bindings';
    if(!binding&&count<482)continue;
    const cols=t.columns.map(c=>[c.name,c.data_type]);
    if(binding&&count<482)cols.pop();
    add('custodial_coverall.'+t.table_name,cols,binding?1:0);
  }
  if(count>=462){
    const dated=[
      ['dated_staffing_baselines','operation_id:uuid envelope:jsonb lunch:jsonb'],
      ['dated_staffing_lunch_proofs','projection_id:uuid document_identity:text projection_json:jsonb document_json:jsonb validator_fingerprint:text'],
      ['absence_alert_observations','service_date:date authority_revision:bigint operation_id:uuid accepted_at:timestamptz prior_day:jsonb accepted_day:jsonb']
    ];
    for(const [name,shape] of dated)add('custodial_coverall.'+name,shape.split(' ').map(c=>c.replace('timestamptz','timestamp with time zone').split(':')));
  }
  return snapshot;
}

export function fixtureState(count){
  const records=fixtureRecords(count);
  return {records,...fixtureObservation(count,records)};
}

export function checkRollbackCases(label,bound,fixture){
  function probe(fault){
    const {owner}=fixture();
    let rolled=false;
    const trace=[];
    const intercept=(name,action)=>{
      const original=owner[name].bind(owner);
      owner[name]=(...args)=>action(original,...args);
    };
    intercept('rollback',async fn=>{
      await fn();rolled=true;trace.push('rollback');
    });
    intercept('rollbackSession',async(fn,id)=>{
      assert.equal(rolled,true);trace.push('outcome');
      const result=await fn(id);
      if(fault==='loss')throw Error('connection lost during readback');
      if(fault==='backend')result.backend++;
      if(fault==='role')result.currentRole='other';
      if(['COMMITTED','UNRESOLVED'].includes(fault))result.outcome=fault;
      return result;
    });
    intercept('ledger',async fn=>{
      const rows=await fn();
      if(!rolled)return rows;
      trace.push('history');
      if(fault==='extra'||fault==='interrupted')return [...rows,rows.at(-1)];
      if(fault==='changed')return rows.with(-1,{...rows.at(-1),name:'changed'});
      return rows;
    });
    intercept('settings',async(fn,sql)=>{
      const entry=await fn(sql);
      if(rolled){
        trace.push('settings');
        if(fault==='settings')entry.search_path+=' , other';
      }
      return entry;
    });
    intercept('releaseSessionLock',async(fn,name)=>{trace.push('unlock');return fn(name);});
    intercept('discard',async fn=>{trace.push('discard');return fn();});
    if(fault==='interrupted')owner.append=async()=>{throw Error('interrupted after body');};
    return {owner,trace};
  }
  test(label+' deferred checks run once after all appends and before the target observation',async()=>{
    const {owner,trace}=probe();
    const observe=owner.scheduleRecords,append=owner.append;
    let writes=0,checks=0,reads=0,start;
    owner.append=async entry=>{
      assert.equal(checks,0);
      writes++;
      return append(entry);
    };
    owner.checkDeferredConstraints=async()=>{
      assert.equal(reads,1);assert.equal(checks++,0);assert.ok(writes>0);
      assert.equal((await owner.ledger()).length,start+writes);
      return true;
    };
    owner.scheduleRecords=async(source,target)=>{
      if(!reads)start=source;
      assert.equal(checks,reads?1:0);reads++;
      return observe(source,target);
    };
    const answer=await bound.checkIsolated(owner);
    assert.equal(writes,answer.units);assert.equal(reads,3);assert.equal(checks,1);
    assert.equal(trace[0],'rollback');
  });
  test(label+' deferred checks require a capable owner before the first write',async()=>{
    const {owner,trace}=probe();
    let writes=0;
    delete owner.checkDeferredConstraints;
    owner.body=async()=>{writes++;throw Error('unexpected body');};
    await assert.rejects(bound.checkIsolated(owner),/Deferred constraint check required/);
    assert.equal(writes,0);
    assert.equal(trace[0],'rollback');
  });
  for(const fault of ['missing','failed','changed']){
    test(label+' deferred checks reject '+fault+' result and verify rollback',async()=>{
      const {owner,trace}=probe();
      const history=owner.ledger;
      owner.checkDeferredConstraints=async()=>{
        if(fault==='failed')throw Error('unresolved deferred reference');
        if(fault==='missing')return undefined;
        owner.ledger=async()=>{
          owner.ledger=history;
          return (await history()).slice(0,-1);
        };
        return true;
      };
      await assert.rejects(bound.checkIsolated(owner),fault==='failed'?/unresolved deferred reference/
        :fault==='missing'?/Deferred constraints unverified/:/migration count/);
      assert.deepEqual(trace,['rollback','outcome','history','settings',...Array(4).fill('unlock')]);
    });
  }
  test(label+' rollback proof verifies the original transaction and history before unlocking',async()=>{
    const {owner,trace}=probe();
    const answer=await bound.checkIsolated(owner);
    assert.equal(answer.result,'ROLLED_BACK');assert.equal(answer.executionAuthorized,false);
    assert.equal(answer.rollbackVerified,true);
    assert.deepEqual(trace,['rollback','outcome','history','settings',...Array(4).fill('unlock')]);
  });
  for(const [fault,reason] of [['COMMITTED',/rollback outcome/i],['UNRESOLVED',/rollback outcome/i],
    ['role',/rollback session/i],['backend',/rollback session/i],['loss',/connection lost during readback/],
    ['extra',/migration count/],['changed',/migration metadata/],['settings',/rollback settings/i],
    ['interrupted',/migration count/]]){
    test(label+' rollback proof discards without an unlock on '+fault,async()=>{
      const {owner,trace}=probe(fault);
      await assert.rejects(bound.checkIsolated(owner),reason);
      assert.equal(trace.at(-1),'discard');
      assert.equal(trace.includes('unlock'),false);
      assert.equal(trace.filter(e=>e==='rollback').length,1);
    });
  }
}

export function checkRecordCases(label,bound,fixture){
  checkCatalogCases(label,bound,fixture);
  for(const table of ['public.sessions','public.completion_responses','public.devices',
    'public.custodial_offline_reconciliation_outbox','custodial_employment.local_retained_enrollments_v1',
    'custodial_leadership_private.manager_inspection_results']){
    test(label+' rejects an omitted application table before writing '+table,async()=>{
      const {owner}=fixture(),read=owner.scheduleRecords;
      let writes=0;
      owner.body=async()=>{writes++;throw Error('unexpected body');};
      owner.scheduleRecords=async()=>{
        const state=await read();
        state.records=state.records.filter(r=>r.name!==table);
        return state;
      };
      await assert.rejects(bound.checkIsolated(owner),/Schedule catalog.*table coverage/);
      assert.equal(writes,0);
    });
  }
  test(label+' refuses omitted private enrollment fields across all observations',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let writes=0;
    owner.body=async()=>{writes++;throw Error('unexpected body');};
    owner.scheduleRecords=async()=>{
      const state=await read();
      state.records.find(r=>r.name==='custodial_employment.local_retained_enrollments_v1').fields.pop();
      return state;
    };
    await assert.rejects(bound.checkIsolated(owner),/Schedule records changed.*local_retained_enrollments_v1/);
    assert.equal(writes,0);
  });
  for(const phase of ['target','rollback','interrupted']){
    for(const table of ['public.sessions','custodial_employment.local_retained_enrollments_v1',
      'public.custodial_offline_reconciliation_outbox','public.custodial_release_authority_restore_inventory']){
      test(label+' rejects a same-count edit to '+table+' at '+phase,async()=>{
        const {owner}=fixture(),read=owner.scheduleRecords,rollback=owner.rollback;
        let reads=0,rolled=false,discarded=false,unlocks=0;
        owner.rollback=async()=>{await rollback();rolled=true;};
        owner.discard=async()=>{discarded=true;};
        owner.releaseSessionLock=async()=>{unlocks++;return true;};
        if(phase==='interrupted')owner.body=async()=>{throw Error('interrupted');};
        owner.scheduleRecords=async()=>{
          const state=await read();
          if(phase==='target'?++reads===2:rolled)state.records.find(r=>r.name===table).digest='9'.repeat(64);
          return state;
        };
        await assert.rejects(bound.checkIsolated(owner),/Schedule records changed/);
        assert.equal(rolled,true);
        assert.equal(discarded,phase!=='target');
        assert.equal(unlocks,phase==='target'?4:0);
      });
    }
  }
  if(label==='Scheduler'){
    for(const fault of ['absent','wrong table','missing entry','extra entry','layout','failed read','changed after reading']){
      test('Scheduler rejects an invalid recovery inventory checkpoint with '+fault,async()=>{
        const {owner}=fixture(),body=owner.body,read=owner.reboundInventory;
        let writes=0;
        owner.body=async sql=>{writes++;return body(sql);};
        if(fault==='absent')delete owner.reboundInventory;
        else owner.reboundInventory=async()=>{
          assert.equal(writes,1);
          if(fault==='failed read')throw Error('checkpoint unavailable');
          const row=await read();
          if(fault==='wrong table')row.name='public.sessions';
          if(fault==='missing entry')row.rows--;
          if(fault==='extra entry')row.rows++;
          if(fault==='layout')row.fields.pop();
          if(fault==='changed after reading')row.digest='6'.repeat(64);
          return row;
        };
        await assert.rejects(bound.checkIsolated(owner),fault==='changed after reading'?/Schedule records changed/:/checkpoint/i);
        assert.equal(writes,fault==='absent'?0:fault==='changed after reading'?24:1);
      });
    }
  }
  test(label+' requires time off, daily history and workload records before the first unit',async()=>{
    assert.equal(new Set(publicScheduleTables).size,72);
    for(const name of [...dayRecords,'weekly_schedule_slot_availability','weekly_schedule_command_receipts']){
      const {owner}=fixture(),read=owner.scheduleRecords;
      let bodies=0;
      owner.scheduleRecords=async()=>{
        const state=await read();
        state.records=state.records.filter(row=>row.name!=='public.'+name);
        return state;
      };
      owner.body=async()=>{bodies++;throw Error('unexpected body');};
      await assert.rejects(bound.checkIsolated(owner),new RegExp('Missing schedule table '+name+'$'));
      assert.equal(bodies,0);
    }
  });
  test(label+' rejects the same omitted PTO field in every read',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let bodies=0;
    owner.scheduleRecords=async()=>{
      const state=await read();
      state.records.find(row=>row.name==='public.employee_pto').fields.pop();
      return state;
    };
    owner.body=async()=>{bodies++;throw Error('unexpected body');};
    await assert.rejects(bound.checkIsolated(owner),/Schedule records changed.*employee_pto/);
    assert.equal(bodies,0);
  });
  for(const phase of ['target','rollback','interrupted']){
    test(label+' catches changed absence dates without a row count change at '+phase,async()=>{
      const {owner}=fixture(),read=owner.scheduleRecords,rollback=owner.rollback;
      let rolled=false,reads=0;
      owner.rollback=async()=>{await rollback();rolled=true;};
      if(phase==='interrupted')owner.body=async()=>{throw Error('interrupted');};
      owner.scheduleRecords=async()=>{
        const state=await read();reads++;
        if(phase==='target'?(!rolled&&reads===2):rolled)
          state.records.find(row=>row.name==='public.daily_absence_overrides').digest='3'.repeat(64);
        return state;
      };
      await assert.rejects(bound.checkIsolated(owner),/Schedule records changed/);
      assert.equal(rolled,true);
      assert.equal(reads,phase==='interrupted'?2:3);
    });
  }
  for(const phase of ['target','rollback','interrupted']){
    test(label+' rejects a changed lunch with the same row count at '+phase,async()=>{
      const {owner}=fixture(),read=owner.scheduleRecords;
      let rolled=false,reads=0,unlocks=0,discard=0;
      const rollback=owner.rollback;
      owner.rollback=async()=>{await rollback();rolled=true;};
      owner.releaseSessionLock=async()=>{unlocks++;return true;};
      owner.discard=async()=>{discard++;};
      if(phase==='interrupted')owner.body=async()=>{throw Error('partial body');};
      owner.scheduleRecords=async()=>{
        const state=await read(),rows=state.records;reads++;
        if(phase==='target'?(!rolled&&reads===2):rolled)
          rows.find(row=>row.name==='public.weekly_schedule_lunch_documents').digest='2'.repeat(64);
        return state;
      };
      await assert.rejects(bound.checkIsolated(owner),/Schedule records changed/);
      assert.equal(rolled,true);
      assert.equal(reads,phase==='interrupted'?2:3);
      assert.equal(unlocks,phase==='target'?4:0);
      assert.equal(discard,phase==='target'?0:1);
    });
  }
  test(label+' requires CoverAll handout links before checking any change',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let bodies=0;
    owner.scheduleRecords=async()=>{
      const state=await read();
      state.records=state.records.filter(row=>row.name!=='public.static_weekly_coverall_access_links');
      return state;
    };
    owner.body=async()=>{bodies++;throw Error('unexpected body');};
    await assert.rejects(bound.checkIsolated(owner),/Missing schedule table static_weekly_coverall_access_links/);
    assert.equal(bodies,0);
  });
  test(label+' requires schedule exception commands before checking any change',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let bodies=0;
    owner.scheduleRecords=async()=>{
      const state=await read();
      state.records=state.records.filter(row=>row.name!=='public.weekly_schedule_exception_commands');
      return state;
    };
    owner.body=async()=>{bodies++;throw Error('unexpected body');};
    await assert.rejects(bound.checkIsolated(owner),/Missing schedule table weekly_schedule_exception_commands/);
    assert.equal(bodies,0);
  });
  test(label+' refuses an incomplete employee comparison before the first unit',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let bodies=0;
    owner.scheduleRecords=async()=>{
      const state=await read();
      state.records=state.records.filter(row=>row.name!=='public.employees');
      return state;
    };
    owner.body=async()=>{bodies++;throw Error('unexpected body');};
    await assert.rejects(bound.checkIsolated(owner),/Missing schedule table/);
    assert.equal(bodies,0);
  });
  test(label+' refuses a changed assignment even when a reader reuses its first response',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let first,reads=0;
    owner.scheduleRecords=async()=>{
      const state=await read(),observed=state.records;
      if(++reads===1)first=observed.find(t=>t.name==='public.weekly_schedule_projection_assignments');
      if(reads===2){
        first.fields[0][0]='changed';
        observed.find(t=>t.name===first.name).fields=first.fields;
      }
      return state;
    };
    await assert.rejects(bound.checkIsolated(owner),/Schedule records changed/);
  });
  test(label+' requires the correct table changes for the stage',async()=>{
    const {owner}=fixture(),read=owner.scheduleRecords;
    let reads=0;
    owner.scheduleRecords=async()=>{
      const state=await read(),rows=state.records;
      if(++reads===2){
        if(label==='Manager')rows.find(r=>r.name.endsWith('.manual_application_bindings')).unlinked=false;
        else if(label==='Scheduler')rows.find(r=>r.name.endsWith('.dated_staffing_baselines')).fields.pop();
        else rows.find(r=>r.name.endsWith('.regular_hires')).fields.pop();
      }
      return state;
    };
    await assert.rejects(bound.checkIsolated(owner),/unexpectedly linked|Unexpected (Scheduler|Manager) table/);
  });
  test(label+' requires independent roster assignments and their ending dates',async()=>{
    for(const name of ['weekly_roster_slots','weekly_roster_slot_incumbencies','weekly_roster_slot_incumbency_closures',
      'weekly_roster_slot_staffing_states']){
      const {owner}=fixture(),read=owner.scheduleRecords;
      owner.scheduleRecords=async()=>{
        const state=await read();
        state.records=state.records.filter(r=>r.name!=='public.'+name);
        return state;
      };
      await assert.rejects(bound.checkIsolated(owner),/Missing schedule table/);
    }
  });
  test(label+' rejects a missing observer without claiming data preservation',async()=>{
    const {owner}=fixture();
    delete owner.scheduleRecords;
    await assert.rejects(bound.checkIsolated(owner),/Schedule record reader/);
  });
}

import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {readMigrationReplayPlan} from '../migration-replay-order.mjs';

// Focused database regression for the two guarded transitions in the installed
// history. The populated release runner still owns full-catalog qualification.
export function inspectionPredecessorFixture(root) {
  const capture=JSON.parse(readFileSync(resolve(root,'release/schema-evidence/SOURCE311_PRODUCTION_ROLE_ORDER_TARGET_CAPTURE.json')));
  assert.equal(capture.target_ledger_count,412);
  const expected=new Map(capture.catalog.functions.map(row=>[row.schema_name+'.'+row.function_name,row.definition]));
  const plan=readMigrationReplayPlan(root);
  const migration=version=>{
    const matches=plan.files.filter(name=>name.startsWith(version+'_'));
    assert.equal(matches.length,1);
    return {order:plan.files.indexOf(matches[0]),sql:readFileSync(resolve(root,'supabase/migrations',matches[0]),'utf8')};
  };
  const manualSource=migration('20261110061622'),departure=migration('20261113225512');
  const timing=migration('20261113132242'),phone=migration('20261111172325'),count=migration('20261113164433');
  assert.ok(manualSource.order<departure.order && departure.order<timing.order && timing.order<phone.order && phone.order<count.order);
  const targets=JSON.parse(manualSource.sql.split('$targets$')[1]);
  const shifts=JSON.parse(count.sql.split('$count_changes$')[1]);
  const guard=timing.sql.slice(timing.sql.indexOf('CREATE TEMP TABLE timing_preimages'),timing.sql.indexOf('END $preimage$;')+'END $preimage$;'.length);
  const timingInputs=[...guard.matchAll(/\('([^'\n]+)','([0-9a-f]{64})'\)/g)].map(match=>match[1]);
  assert.equal(timingInputs.length,6);assert.equal(shifts.length,8);
  const q=value=>"'"+value.replaceAll("'","''")+"'";
  const name=id=>id.split('(')[0].replace(/^public\./,'');
  const lookup=id=>{const def=expected.get('public.'+name(id));assert.ok(def,id);return def;};
  const ids=new Set([...timingInputs,...shifts.map(s=>s.identity)]);
  const ddl=(sql,routine)=>{
    const pattern=new RegExp('CREATE OR REPLACE FUNCTION public\\.'+routine+'\\(', 'i');
    const start=sql.search(pattern);assert.notEqual(start,-1,routine);
    const definition=sql.slice(start);
    const tag=/\bAS\s+(\$[a-z_0-9]*\$)/i.exec(definition);
    const end=definition.indexOf(tag[1],tag.index+tag[0].length);assert.notEqual(end,-1);
    return definition.slice(0,end+tag[1].length)+';';
  };
  const before=[...new Set([...ids].map(lookup))];
  const authority='custodial_release_canary_authority_surface';
  const checkedTarget=(id,digest)=>`do $$begin assert public.static_weekly_digest_text(pg_get_functiondef(${q(id)}::regprocedure))=${q(digest)},${q(id)};end $$;`;
  const repairedManual=shifts.flatMap(change=>{
    const original=lookup(change.identity);
    if(createHash('sha256').update(original).digest('hex')===change.beforeSha256)return [];
    if(name(change.identity)===authority)return []; // The timing migration owns the next canary definition.
    const prior=targets.find(t=>t.identity===change.identity);assert.ok(prior,change.identity);
    assert.equal(prior.replacement_sha256,change.beforeSha256);
    return [checkedTarget(change.identity,prior.preimage_sha256),prior.replacement+';',checkedTarget(change.identity,prior.replacement_sha256)];
  });
  assert.equal(repairedManual.length,6);
  const copiedGuard=capture.catalog.triggers.find(t=>t.trigger_name==='trg_custodial_release_authority_restore_inventory_immutable');
  assert.equal(copiedGuard.enabled,'A');
  const completeBody=sql=>{
    const match=/^[^]*?^BEGIN;\s*$([^]*)^COMMIT;\s*$/im.exec(sql);
    assert.ok(match,'expected one top-level transaction');
    return match[1];
  };
  const rowTypes=new Set([...timing.sql.matchAll(/public\.(\w+)%rowtype/gi)].map(m=>m[1]));
  const tables=[...rowTypes].map(table=>{
    const columns=capture.catalog.columns.filter(c=>c.schema_name==='public' && c.table_name===table);
    assert.ok(columns.length);
    return 'create table public.'+table+' ('+columns.map(c=>'"'+c.column_name+'" '+c.data_type).join(',')+');';
  });
  const registered=shifts.filter(s=>s.inventoryFunction).map(s=>s.identity);
  const neededGrants=shifts.filter(s=>s.inventoryGrant).map(s=>s.grantIdentity);
  return `
    create schema if not exists extensions;
    create extension if not exists pgcrypto with schema extensions;
    begin;
    do $$begin if not exists(select 1 from pg_roles where rolname='static_weekly_runtime_20260823') then create role static_weekly_runtime_20260823 nologin;end if;end $$;
    set local check_function_bodies=off;
    ${lookup('static_weekly_digest_text')};
    ${lookup('static_weekly_manual_absence_policy')};
    ${lookup('custodial_release_authority_current_grant_definition')};
    ${before.map(def=>def+';').join('\n')}
    ${tables.join('\n')}
    create table public.custodial_release_authority_restore_inventory
      (inventory_id uuid primary key default gen_random_uuid(),restore_order integer unique not null,
       object_kind text,object_identity text,definition_sql text,definition_sha256 text,captured_at timestamptz default now());
    create temp table departure_functions_before as select p.oid,pg_get_functiondef(p.oid) definition_sql
      from pg_proc p where oid='public.${authority}()'::regprocedure;
    ${repairedManual.join('\n')}
    ${ddl(departure.sql,'custodial_native_provider_events_at')}
    ${ddl(departure.sql,'custodial_native_provider_event_decisions')}
    ${departure.sql.match(/DO \$canary_successor\$[\s\S]*?END \$canary_successor\$;/)[0]}
    insert into public.custodial_release_authority_restore_inventory
      (restore_order,object_kind,object_identity,definition_sql,definition_sha256)
      select row_number() over(order by id),'function',id,pg_get_functiondef(id::regprocedure),public.static_weekly_digest_text(pg_get_functiondef(id::regprocedure))
      from (select min(id) id from unnest(array[${[...timingInputs,...registered].map(q)}]) ids(id) group by id::regprocedure) source;
    insert into public.custodial_release_authority_restore_inventory
      (restore_order,object_kind,object_identity,definition_sql,definition_sha256)
      select 900000+row_number() over(order by id),'grant',id,definition,public.static_weekly_digest_text(definition)
      from unnest(array[${neededGrants.map(q)}]) rows(id) cross join lateral
        (select public.custodial_release_authority_current_grant_definition(id) definition) g;
    ${lookup('custodial_reject_release_authority_inventory_mutation')};
    ${copiedGuard.definition};
    alter table public.custodial_release_authority_restore_inventory enable always trigger trg_custodial_release_authority_restore_inventory_immutable;
    commit;
    create temporary table inventory_before as table public.custodial_release_authority_restore_inventory;
    create temporary table routines_before as
      select p.oid,p.proowner,p.proacl,pg_get_functiondef(p.oid) definition from pg_proc p
      where p.oid in (select id::regprocedure from unnest(array[${[...ids].map(q)}]) original(id));
    begin;
    ${completeBody(timing.sql)}
    ${shifts.map(s=>checkedTarget(s.identity,s.beforeSha256)).join('\n')}
    ${completeBody(count.sql)}
    ${shifts.map(s=>checkedTarget(s.identity,s.afterSha256)).join('\n')}
    rollback;
    do $$begin
      assert not exists(table inventory_before except table public.custodial_release_authority_restore_inventory);
      assert not exists(table public.custodial_release_authority_restore_inventory except table inventory_before);
      assert not exists(select 1 from routines_before b left join pg_proc p on p.oid=b.oid
        where p.oid is null or (p.proowner,p.proacl,pg_get_functiondef(p.oid)) is distinct from (b.proowner,b.proacl,b.definition));
      assert to_regprocedure('public.custodial_native_schedule_accepted_releases()') is null;
      assert (select tgenabled='A' from pg_trigger where tgrelid='public.custodial_release_authority_restore_inventory'::regclass
        and tgname='trg_custodial_release_authority_restore_inventory_immutable');
    end $$;
  `;
}

import assert from 'node:assert/strict';
import {planEventOwnerRestore} from './isolated-event-owner-schema.mjs';
import {retainedDigestCreate,retainedDigestOwnerClient} from './retained-pgcrypto-owner.mjs';
const sql = `
--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

--
-- Name: FUNCTION digest(bytea, text); Type: ACL; Schema: extensions; Owner: postgres
--

GRANT ALL ON FUNCTION extensions.digest(bytea, text) TO postgres WITH GRANT OPTION;
--
-- Name: FUNCTION digest(text, text); Type: ACL; Schema: extensions; Owner: postgres
--
REVOKE ALL ON FUNCTION extensions.digest(text, text) FROM postgres;`;
const planFor = input => planEventOwnerRestore(input + `
CREATE FUNCTION public.original_guard() RETURNS event_trigger LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
ALTER FUNCTION public.original_guard() OWNER TO postgres;
-- Name: original_event; Type: EVENT TRIGGER; Schema: -; Owner: postgres
CREATE EVENT TRIGGER original_event ON ddl_command_start EXECUTE FUNCTION public.original_guard();
ALTER EVENT TRIGGER original_event OWNER TO postgres;`);
const plan=planFor(sql);
const original=retainedDigestCreate(plan);
for(const changed of [sql.replace('Owner: postgres','Owner: other'),sql.replace('WITH SCHEMA extensions','WITH SCHEMA public'),
                      sql.replace('GRANT ALL ON FUNCTION extensions.digest','GRANT ALL ON FUNCTION extensions.other'),
                      sql+sql.replace('Owner: postgres','Owner: other'),sql.slice(0,sql.indexOf('-- Name: FUNCTION'))]){
  assert.throws(()=>retainedDigestCreate(planFor(changed)));
}
const identities=['extensions.digest(bytea,text)','extensions.digest(text,text)'];
for(const refusal of ['none','create','second-owner','unexpected-member']){
  const owners=new Map(identities.map(id=>[id,'supabase_admin']));
  const calls=[];
  const client={async query(stmt){
    calls.push(stmt);
    if(stmt.includes("as installed"))return {rows:[{current_user:'supabase_admin',session_user:'supabase_admin',installed:false}]};
    if(stmt==='BEGIN'||stmt==='COMMIT')return;
    if(stmt==='ROLLBACK'){for(const id of identities)owners.set(id,'supabase_admin');return;}
    if(stmt===original){if(refusal==='create')throw Error('fixture refused');return {rows:[]};}
    if(stmt.includes('p.proowner'))return {rows:identities.map(identity=>({identity,owner:refusal==='unexpected-member'?'other':owners.get(identity)}))};
    const id=identities.find(identity=>stmt==='ALTER FUNCTION '+identity+' OWNER TO postgres');
    assert.ok(id,'Unexpected SQL');
    if(id===identities[1]&&refusal==='second-owner')throw Error('fixture refused');
    owners.set(id,'postgres');
  }};
  const run=retainedDigestOwnerClient(client,plan).query(original);
  if(refusal==='none'){await run;assert.equal(calls.at(-1),'COMMIT');}
  else {await assert.rejects(run);assert.equal(calls.at(-1),'ROLLBACK');}
  assert.deepEqual([...owners.values()],Array(2).fill(refusal==='none'?'postgres':'supabase_admin'));
}
console.log('5 invalid archives rejected. Both member owners, atomic rollback, and unknown-owner refusal verified.');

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

GRANT ALL ON FUNCTION extensions.digest(bytea, text) TO postgres WITH GRANT OPTION;`;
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
for(const scopeFailure of [false,true]){
  let role='supabase_admin',called=0;
  const client={async query(stmt){
    if(stmt.includes("as installed"))return {rows:[{current_user:role,session_user:'supabase_admin',installed:false}]};
    if(stmt==='SET ROLE postgres'){role='postgres';return;}
    if(stmt==='RESET ROLE'){role='supabase_admin';return;}
    if(stmt===original){assert.equal(role,'postgres');called++;if(scopeFailure)throw Error('refused');return {rows:[]};}
    if(stmt.includes('p.proowner'))return {rows:[{owner:'postgres'}]};
    if(stmt==='select current_user, session_user')return {rows:[{current_user:role,session_user:'supabase_admin'}]};
    assert.fail('unexpected query');
  }};
  const wrapped=retainedDigestOwnerClient(client,plan);
  if(scopeFailure)await assert.rejects(wrapped.query(original),/refused/);
  else await wrapped.query(original);
  assert.equal(role,'supabase_admin');assert.equal(called,1);
}
console.log('5 invalid archives rejected. Original bytes and role reset verified on success and failure.');

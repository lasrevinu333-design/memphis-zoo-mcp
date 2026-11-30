import assert from 'node:assert/strict';

const create = 'CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;';
const createHeader = '-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -';
const signatures = ['digest(bytea, text)', 'digest(text, text)'];
const sqlBody = statement => statement.text.slice(statement.leading.length).trim();
const hasHeader = (statement,header) => statement.leading.trim().split('\n').slice(-3).join('\n') === '--\n'+header+'\n--';

export function retainedDigestCreate(plan) {
  const statements = plan.commands.flatMap(command => command.statements);
  const creators = statements.filter(s => sqlBody(s) === create && hasHeader(s,createHeader));
  assert.equal(creators.length,1,'Expected the single archived pgcrypto create');
  for(const signature of signatures){
    const heading='-- Name: FUNCTION '+signature+'; Type: ACL; Schema: extensions; Owner: ';
    const evidence=statements.filter(s => s.leading.split('\n').some(line=>line.startsWith(heading)));
    assert.equal(evidence.length,1,'Expected a unique signed digest ACL record');
    const ownerRecord=evidence[0],position=statements.indexOf(ownerRecord);
    assert.ok(hasHeader(ownerRecord,heading+'postgres'),'Archive digest owner must be postgres');
    assert.ok(position>statements.indexOf(creators[0]),'Digest ACL must follow extension creation');
    const acl=sqlBody(sqlBody(ownerRecord)==='SET SESSION AUTHORIZATION postgres;'?statements[position+1]:ownerRecord);
    const prefixes=['REVOKE ALL ON FUNCTION ','GRANT ALL ON FUNCTION ','GRANT EXECUTE ON FUNCTION ','REVOKE EXECUTE ON FUNCTION '];
    assert.ok(prefixes.some(prefix => acl.startsWith(prefix+'extensions.'+signature+' ')),
      'Archive digest owner evidence must accompany its ACL');
  }
  return creators[0].text;
}

// On the pinned managed image, extension installation internally changes to
// supabase_admin even under SET ROLE postgres. Native pg_dump omits member
// CREATE/OWNER statements. Its signed routine ACL headers retain their owners.
const inspectMembers = `select p.oid::regprocedure::text as identity,p.proowner::regrole::text as owner
 from pg_proc p join pg_depend d on d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e'
 join pg_extension e on e.oid=d.refobjid and d.refclassid='pg_extension'::regclass
 where e.extname='pgcrypto' and e.extversion='1.3' and e.extnamespace='extensions'::regnamespace
 and p.pronamespace=e.extnamespace and p.oid in ('extensions.digest(bytea,text)'::regprocedure,'extensions.digest(text,text)'::regprocedure)
 order by identity`;
const identities = ['extensions.digest(bytea,text)','extensions.digest(text,text)'];

export function retainedDigestOwnerClient(client,plan) {
  const originalCreate = retainedDigestCreate(plan);
  return {async query(statement,...args) {
    if(statement!==originalCreate)return client.query(statement,...args);
    const initial=(await client.query("select current_user, session_user, exists(select from pg_extension where extname='pgcrypto') as installed")).rows[0];
    assert.deepEqual(initial,{current_user:'supabase_admin',session_user:'supabase_admin',installed:false});
    await client.query('BEGIN');
    try {
      const result=await client.query(statement,...args);
      const members=(await client.query(inspectMembers)).rows;
      assert.deepEqual(members.map(m=>m.identity),identities,'Expected both installed pgcrypto members');
      for (const {identity,owner} of members) {
        assert.ok(['supabase_admin','postgres'].includes(owner),'Unrecognized installed member owner');
        if (owner!=='postgres') await client.query('ALTER FUNCTION '+identity+' OWNER TO postgres');
      }
      assert.deepEqual((await client.query(inspectMembers)).rows,
        identities.map(identity=>({identity,owner:'postgres'})),'Restored owners differ from signed archive');
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }
  }};
}

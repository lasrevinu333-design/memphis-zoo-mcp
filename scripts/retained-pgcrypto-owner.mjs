import assert from 'node:assert/strict';

const create = 'CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;';
const aclHeader = '-- Name: FUNCTION digest(bytea, text); Type: ACL; Schema: extensions; Owner: postgres';
const createHeader = '-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -';
const sqlBody = statement => statement.text.slice(statement.leading.length).trim();
const hasHeader = (statement,header) => statement.leading.trim().split('\n').slice(-3).join('\n') === '--\n'+header+'\n--';

// Native pg_dump omits the extension owner on CREATE, but includes the
// digest routine's original owner in the same signed archive's ACL entry.
export function retainedDigestCreate(plan) {
  const statements = plan.commands.flatMap(command => command.statements);
  const creators = statements.filter(s => sqlBody(s) === create && hasHeader(s,createHeader));
  const evidence = statements.filter(s => hasHeader(s,aclHeader));
  assert.equal(creators.length,1,'Expected the single archived pgcrypto create');
  assert.equal(evidence.length,1,'Expected the signed owner on the digest ACL');
  assert.equal(statements.filter(s => s.leading.split('\n').some(line =>
    line.startsWith('-- Name: FUNCTION digest(bytea, text); Type: ACL; Schema: extensions; Owner: '))).length,1,
    'Conflicting digest owner records in archive');
  const aclStatement = sqlBody(evidence[0])==='SET SESSION AUTHORIZATION postgres;'
    ? statements[statements.indexOf(evidence[0])+1] : evidence[0];
  const acl = sqlBody(aclStatement);
  assert.ok(/^(GRANT|REVOKE) (ALL|EXECUTE) ON FUNCTION extensions\.digest\(bytea, text\) (TO|FROM) /.test(acl),
    'Archive digest owner evidence must accompany its ACL');
  assert.ok(statements.indexOf(evidence[0])>statements.indexOf(creators[0]),'Digest ACL must follow extension creation');
  return creators[0].text;
}

export function retainedDigestOwnerClient(client,plan) {
  const originalCreate = retainedDigestCreate(plan);
  return {async query(statement,...args) {
    if(statement!==originalCreate)return client.query(statement,...args);
    const initial=(await client.query("select current_user, session_user, exists(select from pg_extension where extname='pgcrypto') as installed")).rows[0];
    assert.deepEqual(initial,{current_user:'supabase_admin',session_user:'supabase_admin',installed:false});
    await client.query('SET ROLE postgres');
    try {
      const result=await client.query(statement,...args);
      const member=await client.query("select p.proowner::regrole::text as owner from pg_proc p where p.oid=to_regprocedure('extensions.digest(bytea,text)')");
      assert.deepEqual(member.rows,[{owner:'postgres'}],'Restored pgcrypto digest owner differs from signed archive');
      return result;
    } finally {
      await client.query('RESET ROLE');
      assert.deepEqual((await client.query('select current_user, session_user')).rows,
        [{current_user:'supabase_admin',session_user:'supabase_admin'}]);
    }
  }};
}

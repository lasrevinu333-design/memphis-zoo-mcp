import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {planEventOwnerRestore} from './isolated-event-owner-schema.mjs';
import {retainedDigestCreate} from './retained-pgcrypto-owner.mjs';
const path=join(process.env.RESTORE_SOURCE_DIR,'inventory','application-schema.sql');
const sql=readFileSync(path,'utf8'),plan=planEventOwnerRestore(sql);
const statements=plan.commands.flatMap(cmd=>cmd.statements);
const rows=[];
const roles=new Set(['postgres','supabase_admin','dashboard_user','anon','authenticated','service_role','-']);
for(const s of statements){
  for(const line of s.leading.split('\n')){
    const m=/^-- Name: (pgcrypto|EXTENSION pgcrypto|FUNCTION digest\(bytea, text\)|FUNCTION digest\(text, text\)); Type: (EXTENSION|ACL|COMMENT); Schema: (-|extensions); Owner: (.+)$/.exec(line.trimEnd());
    if(!m)continue;
    const words=s.tokens.map(t=>t.value);
    // Only known archive headings, identities and fixed statement classifications.
    rows.push({name:m[1],kind:m[2],schema:m[3],owner:roles.has(m[4])?m[4]:'other',
      statement:['create','comment','grant','revoke','set'].includes(words[0])?words[0]:'other',
      digest_function:words.includes('digest'),extension:words.includes('pgcrypto'),
      postgres:words.includes('postgres'),dashboard_user:words.includes('dashboard_user'),
      with_grant_option:words.slice(-4).join(' ')==='with grant option ;'});
  }
}
let proof;
try {retainedDigestCreate(plan);proof='matches';}
catch(e){assert(e instanceof assert.AssertionError);proof=String(e.message).split('\n')[0];assert.match(proof,/^(Expected|Conflicting|Archive|Digest)/);}
console.log(JSON.stringify({schema_sha256:createHash('sha256').update(sql).digest('hex'),owner_proof:proof,rows}));

import assert from 'node:assert/strict';
import test from 'node:test';
import { DIGEST_DEPENDENCIES, renderChecks } from '../src/observer-constraint-rendering.js';

const key = {schema_name:'public', table_name:'examples', constraint_name:'exact_bytes'};
const row = {
  ...key, constraint_type:'c', validated:true,
  definition:"CHECK (checksum = encode(extensions.digest(blob_bytes, 'sha256'::text), 'hex'::text))",
};
const bound = { ...key, function_schema:'extensions', extension_name:'pgcrypto',
  args:'17 25', return_type:17, dependency_type:'n' };
const read = (extra={}) => async sql => {
  assert.equal(sql,DIGEST_DEPENDENCIES);
  return {ok:true, row_limit_truncated:false, response_truncated:false, rows:[bound], ...extra};
};
test('same bound pgcrypto digest renders identically from both readers',async()=>{
  for (const expr of ['blob_bytes',"convert_to(original_utf8, 'UTF8'::name)"]) {
    const input={ ...row,definition:row.definition.replace('blob_bytes',expr) };
    const expected={ ...input,definition:input.definition.replace('extensions.','') };
    assert.deepEqual(await renderChecks([Object.freeze(input)],read()),[expected]);
    assert.deepEqual(await renderChecks([expected],read()),[expected]);
    assert.deepEqual(await renderChecks([{...input,validated:false}],read()),[{...expected,validated:false}]);
  }
});
test('a changed dependency or an incomplete snapshot stops observation',async()=>{
  for(const field of Object.keys(bound)) {
    await assert.rejects(renderChecks([row],read({rows:[{...bound,[field]:'other'}]})));
  }
  for(const extra of [{ok:false},{row_limit_truncated:true},{response_truncated:true},{rows:null},{rows:[]},{rows:[bound,bound]}]){
    await assert.rejects(renderChecks([row],read(extra)));
  }
});
test('non-checksum expressions, quoted text and other schemas stay distinct',async()=>{
  const rows=[{...row,constraint_type:'f'}, {...row,definition:row.definition.replace('sha256','sha512')},
    {...row,definition:row.definition.replace('extensions.','other.')},
    {...row,definition:"CHECK (text_value = 'encode(extensions.digest(payload)'::text)"}];
  assert.equal(await renderChecks(rows,async()=>assert.fail('unexpected binding lookup')),rows);
});

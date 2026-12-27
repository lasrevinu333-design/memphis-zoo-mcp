// Exercise the actual wrapper with no daemon, credentials or registry.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import test from 'node:test';

const source=readFileSync(new URL('./release-migration-plan-database-isolated-tests.sh',import.meta.url),'utf8');
const pin='supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed';
const id='sha256:'+'a'.repeat(64);
const start=source.indexOf('\n',source.indexOf('container="mz_schema_rebuild_releaseplan_'));
const end=source.indexOf('node scripts/release-migration-fixture-guard-tests.mjs');
assert.ok(start>0&&end>start&&source.includes("\nimage='"+pin+"'\n"));
const program=source.slice(start,end);
assert.ok(source.indexOf('container_id="$(docker run --pull=never ',end)>end);
function exercise(mode){
  // Empty PATH prevents the stub from ever invoking a real CLI.
  const child=spawnSync('/bin/bash',['--noprofile','--norc','-c',`
    set -euo pipefail
    image="$PIN"
    pulled=false
    timeout(){
      [[ "$*" == "--signal=TERM --kill-after=5s 180s docker pull $PIN" ]] || exit 90
      shift 3
      "$@"
    }
    docker(){
      if [[ "$*" == "image inspect --format {{.Id}} $PIN" ]]; then
        echo inspect >&3
        if [[ "$MODE" = unavailable ]]; then echo "Cannot connect to Docker" >&2; return 1; fi
        if [[ "$MODE" = other ]]; then echo "Error: No such image: other" >&2; return 1; fi
        if [[ "$MODE" = invalid ]]; then echo invalid; return 0; fi
        if [[ "$MODE" = cached || ( "$pulled" = true && "$MODE" != absent ) ]]; then echo "$ID"; return 0; fi
        if [[ "$MODE" = older ]]; then echo "Error: No such image: $PIN" >&2
        else printf '\\nError response from daemon: No such image: %s\\n' "$PIN" >&2; fi
        return 1
      fi
      if [[ "$*" == "pull $PIN" && "$pulled" = false ]]; then
        echo pull >&3
        pulled=true
        [[ "$MODE" != denied ]] || return 1
        return 0
      fi
      exit 91
    }
    ${program}
    [[ "$image_id" == "$ID" ]] || exit 92
    echo verified >&3
  `],{env:{PATH:'/no-binaries',PIN:pin,ID:id,MODE:mode},encoding:'utf8',timeout:3000,stdio:['ignore','pipe','pipe','pipe']});
  assert.ifError(child.error);
  assert.equal(child.signal,null);
  return [child.status,child.output[3].trim().split('\n')];
}
test('cold migration fixture fetches the original digest once then inspects it',()=>{
  for(const mode of ['cold','older'])assert.deepEqual(exercise(mode),[0,['inspect','pull','inspect','verified']]);
});
test('preloaded migration fixture stays offline',()=>{
  assert.deepEqual(exercise('cached'),[0,['inspect','verified']]);
});
test('unknown daemon errors, unrelated misses and malformed identities cannot start a fixture',()=>{
  for(const mode of ['unavailable','other','invalid'])assert.deepEqual(exercise(mode),[1,['inspect']]);
});
test('pull and second inspection failures cannot fall back or retry',()=>{
  assert.deepEqual(exercise('denied'),[1,['inspect','pull']]);
  assert.deepEqual(exercise('absent'),[1,['inspect','pull','inspect']]);
});

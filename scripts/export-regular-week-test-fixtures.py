#!/usr/bin/env python3
"""Export local synthetic review cases using the matching Scheduler service test.
Arguments are a Scheduler checkout and a NEW private output directory outside
either checkout. Test data can contain reference roster names. Never commit it.
No source changes, network access or package downloads.
"""
from pathlib import Path
from subprocess import run
import sys
if len(sys.argv)!=3:
 raise SystemExit('Use python3 with Scheduler checkout and fresh scratch directory paths')
root=Path(sys.argv[1]).resolve()
out=Path(sys.argv[2]).resolve()
if root in out.parents or Path.cwd().resolve() in out.parents:
 raise SystemExit('Choose a fresh directory outside both checkouts')
source=(root/'scripts/regular-week-service-tests.mjs').read_text()
def insert(text,marker,additional):
 if text.count(marker)!=1: raise SystemExit('Service fixture capture point changed. Recheck the Scheduler test.')
 return text.replace(marker,marker+additional)
# The source under test is unchanged. Record only the mock projection call,
# the accepted prior under that call's source digest and the next dated frame.
instrumented="""
import {writeFileSync} from 'node:fs';
import {prepareRegularContinuation as nextFixtureFrame} from '../src/regular-week-projection.js';
const fixtureDir=process.argv[2];
const capturedInputs=new Map();
function saveFixture(label,value){
 writeFileSync(fixtureDir+'/'+label+'.json',JSON.stringify(value),{mode:0o600,flag:'wx'});
}
"""+source
instrumented=insert(instrumented,"result.compiler_input.version.vacantSlotIds=result.compiler_input.slots.filter(s=>!s.contractorCapacity&&!s.incumbencies.length).map(s=>s.id).sort();",
 """\n  capturedInputs.set(jsonDigest(result.compiler_input),structuredClone(result.compiler_input));""")
instrumented=insert(instrumented,'  lastProjection=projection;',"""
  if(!corruptRead){
   const closing=key.endsWith(id(487));
   const name=key.endsWith(id(489))?'tail':closing?'off':key.endsWith(id(488))?'handoff':String(body.people.length);
   if(name){
    const prior=capturedInputs.get(body.request.binding.sourceDigest);
    assert.ok(prior);
    saveFixture('prior-'+name,prior);
    saveFixture('case-'+name,{body,projection});
    saveFixture('continuation-'+name,nextFixtureFrame(body,projection.source,plus(body.request.binding.publishedThrough,1)));
   }
  }
""")
instrumented=insert(instrumented,"console.log('PASS all 23 Thursday groups explicitly uncovered, no synthetic employees or relief alerts');","""
 const friday='2027-01-01';
 const tailRequest={...body((await get('?effective_start='+friday)).data),effectiveStart:friday,plan:structuredClone(cleared.plan)};
 const tailReview=await verify(tailRequest);
 assert.equal(tailReview.gaps.length,23);
 const tailResult=await issue({key:'regular-week-'+id(489),request:tailRequest,reviewedDigest:tailReview.reviewedDigest,qualifiedHireIds:[]});
 assert.equal(tailResult.receipt.publishedThrough,'2027-01-14');
""")
out.mkdir(mode=0o700)
result=run(['unshare','-Urn','--','node','--input-type=module','-',str(out)],
 input=instrumented,cwd=root/'scripts',text=True,capture_output=True,timeout=60)
if result.returncode:
 print(next((line[:140] for line in result.stderr.splitlines() if 'Error' in line),'Service fixture generation failed'),file=sys.stderr)
 raise SystemExit(1)
for tag in ['7','8','9','off','tail','handoff']:
 for kind in ('prior','case','continuation'):
  if not (out/(kind+'-'+tag+'.json')).is_file():raise SystemExit('Missing '+kind+'-'+tag+'.json')
print('PASS exported six matching service cases, priors and continuations')

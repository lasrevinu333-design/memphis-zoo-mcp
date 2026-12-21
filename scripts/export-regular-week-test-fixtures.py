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
# The source under test is unchanged. Capture the named successful publications,
# the accepted prior under that call's source digest and the next dated frame.
instrumented="""
import {writeFileSync} from 'node:fs';
import {prepareRegularContinuation as nextFixtureFrame} from '../src/regular-week-projection.js';
const fixtureDir=process.argv[2];
const capturedInputs=new Map(),acceptedCases=new Map();
function captureAcceptedCase(label,key,people){
 const accepted=saved.get(key);
 assert.ok(!corruptRead && !acceptedCases.has(label) && accepted);
 const {request:body,receipt}=accepted,projection=lastProjection;
 assert.equal(receipt.key,key);
 assert.equal(receipt.publicationId,projection.publicationId);
 assert.equal(receipt.sourceId,projection.sourceId);
 assert.equal(receipt.versionId,projection.versionId);
 assert.equal(body.people.length,people);
 const prior=capturedInputs.get(body.request.binding.sourceDigest);
 assert.ok(prior);
 const continuation=nextFixtureFrame(body,projection.source,plus(body.request.binding.publishedThrough,1));
 acceptedCases.set(label,structuredClone({prior,case:{body,projection},continuation}));
}
function saveFixture(label,value){
 writeFileSync(fixtureDir+'/'+label+'.json',JSON.stringify(value),{mode:0o600,flag:'wx'});
}
"""+source
instrumented=insert(instrumented,"result.compiler_input.version.vacantSlotIds=result.compiler_input.slots.filter(s=>!s.contractorCapacity&&!s.incumbencies.length).map(s=>s.id).sort();",
 """\n  capturedInputs.set(jsonDigest(result.compiler_input),structuredClone(result.compiler_input));""")
# Several successful requests have the same headcount. Select by scenario
# after confirmation, never by headcount or the first write attempt.
for marker,label,key,people in (
 ('const published=await issue();',"'7'",'published.receipt.key','7'),
 ('const closedResult=await issue(closedCmd);',"'off'",'closedResult.receipt.key','7'),
 ("await issue({key:'regular-week-'+id(488),request:inherited,reviewedDigest:handoffReview.reviewedDigest,qualifiedHireIds:[]});",
  "'handoff'","'regular-week-'+id(488)",'7'),
 ('const published=await issue(cmd);','String(8+n)','published.receipt.key','8+n'),
):
 instrumented=insert(instrumented,marker,f'\n  captureAcceptedCase({label},{key},{people});')
instrumented=insert(instrumented,"console.log('PASS all 23 Thursday groups explicitly uncovered, no synthetic employees or relief alerts');","""
 const friday='2027-01-01';
 const tailRequest={...body((await get('?effective_start='+friday)).data),effectiveStart:friday,plan:structuredClone(cleared.plan)};
 const tailReview=await verify(tailRequest);
 assert.equal(tailReview.gaps.length,23);
 const tailResult=await issue({key:'regular-week-'+id(489),request:tailRequest,reviewedDigest:tailReview.reviewedDigest,qualifiedHireIds:[]});
 assert.equal(tailResult.receipt.publishedThrough,'2027-01-14');
 captureAcceptedCase('tail',tailResult.receipt.key,7);
""")
instrumented+="""
assert.deepEqual([...acceptedCases.keys()].sort(),['7','8','9','handoff','off','tail']);
for(const [label,group] of acceptedCases){
 for(const [kind,value] of Object.entries(group))saveFixture(kind+'-'+label,value);
}
"""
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

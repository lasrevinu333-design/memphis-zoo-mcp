import {productionEnvironment,requireOrigin} from './teton438-promotion.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const repo='lasrevinu333-design/memphis-zoo-mcp';
const owner='lasrevinu333-design';
const ref='refs/heads/codex/custodial-429-rehearsal-preparation';
const workflow=repo+'/.github/workflows/production-backup-teton438-rehearsal.yml@'+ref;
const environment='custodial-production';

// An unprotected or auto-created environment has no genuine approval. Never
// infer approval from the dispatch switch or the existence of a deployment.
export async function requireProductionReview(receipt, env=process.env, request=fetch) {
  const run=env.GITHUB_RUN_ID, sha=env.GITHUB_SHA;
  for (const [key,value] of Object.entries({
    GITHUB_ACTIONS:'true', GITHUB_REPOSITORY:repo, GITHUB_REPOSITORY_ID:'1211694350',
    GITHUB_EVENT_NAME:'workflow_dispatch', GITHUB_JOB:'apply_current429',
    GITHUB_ACTOR:owner, GITHUB_ACTOR_ID:'274282025', GITHUB_TRIGGERING_ACTOR:owner,
    GITHUB_RUN_ATTEMPT:'1', GITHUB_WORKFLOW_REF:workflow, GITHUB_REF:ref,
    CURRENT429_EXPECTED_CANDIDATE:sha, CURRENT429_PRODUCTION_APPLY:'true'
  })) assert.equal(env[key],value,'Wrong review scope: '+key);
  assert.match(run,/^[1-9][0-9]+$/);
  assert.match(sha,/^[a-f0-9]{40}$/);
  assert.ok(receipt.length && env.GH_TOKEN,'Missing review inputs');
  assert.equal(env.CURRENT429_SCOPE,'teton_weekly');
  const original=await requireOrigin(receipt,env,request);
  const digest=createHash('sha256').update(receipt).digest('hex');
  const response=await request('https://api.github.com/repos/'+repo+'/actions/runs/'+run+'/approvals',{
    headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+env.GH_TOKEN},
    redirect:'error',signal:AbortSignal.timeout(10000)
  });
  assert.equal(response.status,200,'Review history unavailable');
  assert.ok(!response.headers.get('link'),'Ambiguous review history');
  return checkProductionReview(await response.json(),run,sha,digest,original);
}

// Apply and the independent artifact reader require the same owner review.
export function checkProductionReview(records,run,sha,digest,original) {
  assert.ok(original?.origin,'Original signed rehearsal required');
  assert.ok(Array.isArray(records) && records.length===1,'One explicit production approval required');
  const [review]=records;
  assert.ok(review.state==='approved' && review.user?.id===274282025 &&
    review.user.login===owner && review.user.type==='User','Owner review required');
  const targets=review.environments;
  assert.ok(Array.isArray(targets) && targets.length===1 && targets[0].name===environment &&
    targets[0].id===productionEnvironment,'Wrong deployment environment');
  assert.ok(review.comment==='apply '+run+' '+original.origin+' '+sha+' '+digest,'Approval must identify the signed receipt');
  return {run,sha,digest,original,environment_id:targets[0].id,reviewer_id:review.user.id};
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const receipt=readFileSync(resolve(process.env.CURRENT429_SIGNED_REHEARSAL_DIR,'production-backup-migration-rehearsal.jsonl'));
  console.log(JSON.stringify(await requireProductionReview(receipt)));
}

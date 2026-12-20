#!/usr/bin/env node
import {prepareCurrentWeekPreview} from '../src/accepted-seven-preview.js';
import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';

const args=process.argv.slice(2),options={};
for(let i=0;i<args.length;i+=2){
  const key=args[i],value=args[i+1];
  assert.ok(['--output','--day','--time'].includes(key)&&value&&!Object.hasOwn(options,key),
    'usage: prepare-approved-manual-week.mjs --output /absolute/new.json [--day friday --time 15:00]');
  options[key]=value;
}
assert.ok(options['--output']&&isAbsolute(options['--output']),'A new absolute output path is required');
assert.equal(Boolean(options['--day']),Boolean(options['--time']),'Day and time must be supplied together');
const {week,compilerData,sourceDraft,at}=prepareCurrentWeekPreview();
const preview=options['--day']?at(options['--day'],options['--time']):null;
writeFileSync(options['--output'],JSON.stringify({week,preview,compilerData,sourceDraft},null,2)+'\n',{flag:'wx',mode:0o600});
console.log(JSON.stringify({schema:week.schema,dataDigest:week.dataDigest,output:options['--output'],days:week.days.length,
  fullHourReliefs:compilerData.lunchCoveragePolicy.loans.length,compilerDataDigest:compilerData.compilerDataDigest,
  assignmentFragments:compilerData.assignmentInputs.length,sourceDraftDigest:sourceDraft.sourceDraftDigest,
  inheritedEligibilityConflicts:sourceDraft.restrictionConflicts.length,activation:week.activation,published:false,receiptEligible:false}));

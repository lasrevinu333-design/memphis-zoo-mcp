import assert from 'node:assert/strict';
import test from 'node:test';
import {parseArgs,runDeviceCheck,setFullyVolumeOnce} from './device-popup-fully-kiosk-test.mjs';

const row = { device_id:'OFFLINE_FIXTURE', user_active:true, role:'employee', display_name:'Fixture employee', msg_user_id:'fixture' };
const actions = [
  ['--send-popup-test'], ['--cleanup-run-id','synthetic-run'], ['--fully-check'], ['--fully-popup'],
  ['--fully-lock-volume'], ['--fully-lock-volume','--fully-apply-lock-settings'],
  ['--fully-lock-volume','--fully-enforce-seconds','120'],
  ['--send-popup-test','--cleanup-run-id','synthetic-run','--fully-popup','--fully-check','--fully-lock-volume','--fully-apply-lock-settings']
];
for (const action of actions) {
  test('dry run is decisive before or after '+action.join(' '),async()=>{
    for(const flags of [['--dry-run',...action],[...action,'--dry-run']]){
      let reads=0;
      const db = new Proxy({}, {get(){assert.fail('Unexpected database effect');}});
      const args=parseArgs([...flags,'--target',row.device_id]);
      const report=await runDeviceCheck(args,db,{
        readRows:async client=>{assert.equal(client,db);reads++;return [row];},
        readFullyConfig:()=>assert.fail('Preview must not contact Fully or read credentials')
      });
      assert.equal(reads,1);
      assert.deepEqual(report.preview.devices.map(x=>x.device_id),[row.device_id]);
      assert.equal(report.preview.cleanup_run_id,action.includes('--cleanup-run-id')?'synthetic-run':null);
      assert.equal(report.preview.inventory,'current_assignments');
      assert.equal(report.popup_sent,undefined);
      assert.equal(report.cleanup,undefined);
      if(action.includes('--fully-lock-volume'))assert.ok(report.preview.devices[0].actions.includes('set volume 100% on streams 3'));
    }
  });
}
test('standalone preview labels the offline inventory and performs no credential lookup',async()=>{
  const result=await runDeviceCheck(parseArgs(['--target','KIOSK_02','--send-popup','--dry-run']),null);
  assert.equal(result.preview.inventory,'historical_fallback');
  assert.deepEqual(result.preview.devices,[{device_id:'KIOSK_02',actions:['legacy popup request (retired)']}]);
  assert.equal(parseArgs([]).dryRun,true);
  assert.equal(parseArgs(['--fully-check']).dryRun,false);
  for(const bad of [['--target','--dry-run'],['--cleanup-run-id'],['--fully-streams','0,wrong'],['--fully-streams','2.5']])
    assert.throws(()=>parseArgs(bad));
});
test('configured media volume and button lock do not enable mute or unrelated controls',async()=>{
  const calls=[];
  const settings={disableVolumeButtons:false,muteAudio:false,volumeButtonSound:false,knoxDisableVolumeButtons:false,
    mdmAddUserRestrictions:'existing',otherRestrictions:'',audioMuted:false};
  const command=async(_device,cmd,params)=>{
    calls.push([cmd,params]);
    return {ok:true,payload:cmd==='listSettings'?settings:{}};
  };
  const args=parseArgs(['--fully-lock-volume','--fully-apply-lock-settings']);
  await setFullyVolumeOnce([{device_id:row.device_id}],args,command);
  assert.deepEqual(calls,[
    ['setAudioVolume',{level:100,stream:3}],['listSettings',{}],
    ['setBooleanSetting',{key:'disableVolumeButtons',value:true}],
    ['setStringSetting',{key:'mdmAddUserRestrictions',value:'existing\nno_adjust_volume'}]
  ]);
  calls.length=0;
  settings.disableVolumeButtons=true;settings.mdmAddUserRestrictions='existing\nno_adjust_volume';
  await setFullyVolumeOnce([{device_id:row.device_id}],args,command);
  assert.deepEqual(calls.map(x=>x[0]),['setAudioVolume','listSettings']);
});

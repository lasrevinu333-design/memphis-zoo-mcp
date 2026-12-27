// Exercise the launcher in a separate Node process without Docker or SQL.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { mock, test } from 'node:test';

test('recorder waits through socket-only bootstrap and restarts, then removes its own container once', async () => {
  const id='a'.repeat(64);
  let removedId, runs=0, checks=0, removals=0, startedAt, socket, launch;
  const snapshots=[null,null,null,null,'1712345678.01','1712345678.01',null,'1712345678.01',
    '1712345679.125','1712345679.125','1712345679.125','1712345679.125'];
  const original=process.exitCode;
  mock.method(childProcess,'execFileSync',(program,args)=>{
    assert.equal(program,'docker');
    if(args[0]==='image' && args[1]==='inspect')return '[]';
    if(args[0]==='run'){launch=args;return id+'\n';}
    if(args[0]==='exec' && args.includes('psql')){
      const i=checks++;
      // The temporary database answers a local socket query, even repeatedly.
      if(!args.includes('127.0.0.1'))return '1\n';
      if(!snapshots[i])throw new Error('not accepting TCP');
      return 'postgres|false|4|'+snapshots[i]+'\n';
    }
    if(args[0]==='exec' && args.includes('chown'))return '';
    if(args[0]==='rm'){removals++;removedId=args.at(-1);return id+'\n';}
    if(args[0]==='ps')return '';
    throw new Error('unexpected command');
  });
  mock.method(childProcess,'spawn',(program,args,options)=>{
    assert.equal(program,process.execPath);
    assert.deepEqual(args,['scripts/production-release-recorder-database-tests.mjs']);
    socket=options.env.RECORDER_TEST_SOCKET;
    runs++;startedAt=checks;
    const processStub=new EventEmitter();
    queueMicrotask(()=>processStub.emit('exit',0,null));
    return processStub;
  });
  mock.method(globalThis,'setTimeout',callback=>queueMicrotask(callback));
  syncBuiltinESMExports();
  try {
    await import('./run-isolated-release-recorder-tests.mjs');
    assert.equal(runs,1);
    assert.equal(startedAt,snapshots.length);
    assert.equal(launch.includes('--rm'),false);
    assert.equal(launch[launch.indexOf('--network')+1],'none');
    assert.equal(launch.includes('--pull=never'),true);
    assert.equal(removals,1);assert.equal(removedId,id);
    assert.equal(existsSync(socket),false);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
    process.exitCode=original;
  }
});

test('failed start recovers only the labeled container and attempts socket cleanup even if chown fails', async () => {
  const id='b'.repeat(64), original=process.exitCode;
  let socket, label, name, removed=false, chown=false;
  mock.method(childProcess,'execFileSync',(bin,args)=>{
    assert.equal(bin,'docker');
    if(args[0]==='image')return '[]';
    if(args[0]==='run'){
      socket=args[args.indexOf('--mount')+1].split('source=')[1].split(',')[0];
      name=args[args.indexOf('--name')+1];
      label=args[args.indexOf('--label')+1];
      throw new Error('start failed after allocation');
    }
    if(args[0]==='ps' && !removed){
      assert.match(label,/^mz[.]recorder=[a-f0-9-]{36}$/);
      assert.ok(args.includes('label='+label) && args.includes('name=^/'+name+'$') && args.includes('--no-trunc'));
      return id+'\n';
    }
    if(args[0]==='ps')return '';
    if(args.includes('chown') && args.includes(id)){chown=true;throw new Error('not running');}
    assert.deepEqual(args,['rm','-f',id]);
    assert.equal(removed,false);removed=true;return id+'\n';
  });
  mock.method(childProcess,'spawn',()=>assert.fail('no child on failed launch'));
  syncBuiltinESMExports();
  try {
    await assert.rejects(import('./run-isolated-release-recorder-tests.mjs?failed-start'),/start failed after allocation/);
    assert.ok(chown && removed);
    assert.equal(existsSync(socket),false);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
    process.exitCode=original;
  }
});

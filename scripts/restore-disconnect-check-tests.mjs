import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {configureRestoreDisconnectCheck, RESTORE_DISCONNECT_CHECK_SQL} from './restore-disconnect-check.mjs';

test('disconnect detection must be acknowledged before restore work', async () => {
  let calls=0;
  await configureRestoreDisconnectCheck({query:async sql=>{
    calls++;assert.equal(sql,RESTORE_DISCONNECT_CHECK_SQL);return {rows:[{interval:'1s'}]};
  }});
  assert.equal(calls,1);
  for(const result of [undefined,{rows:[]},{rows:[{interval:'0'}]},{rows:[{interval:'1s'},{interval:'1s'}]}]) {
    await assert.rejects(configureRestoreDisconnectCheck({query:async()=>result}), /disconnect detection is unavailable/);
  }
  await assert.rejects(configureRestoreDisconnectCheck({query:async()=>{throw Error('server refused');}}), /server refused/);
});

test('all isolated restore connections arm detection before their first lock or transaction',()=>{
  const source=readFileSync(new URL('./production-restore.mjs',import.meta.url),'utf8');
  assert.match(source,/await db\.connect\(\);\s+if \(databaseOnly\) await configureRestoreDisconnectCheck\(db\);/);
  assert.equal([...source.matchAll(/await reader\.connect\(\);\s+await configureRestoreDisconnectCheck\(reader\);/g)].length,2);
});

test('real PostgreSQL releases a killed client transaction and its locks, retaining committed data', {skip:!process.argv.includes('--postgres')},()=>{
  // A new tmpfs-only synthetic database on the existing pinned image. No
  // network, credentials, archived data, VM mounts or production connections.
  const shell=String.raw`set -euo pipefail
initdb -D /fixture/db -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
pg_ctl -D /fixture/db -l /fixture/server.log -o "-c listen_addresses='' -c unix_socket_directories=/fixture -c shared_preload_libraries=''" -w start >/dev/null
trap 'pg_ctl -D /fixture/db -m immediate -w stop >/dev/null' EXIT
export PGHOST=/fixture PGUSER=postgres PGDATABASE=postgres
psql -XAtq -v ON_ERROR_STOP=1 -c 'create table sentinel(n integer primary key);insert into sentinel values(1);' >/dev/null
cat > /fixture/client.sql <<'SQL'
\o /fixture/backend
select pg_backend_pid();
\o /dev/null
select pg_catalog.set_config('client_connection_check_interval','0',false);
begin;
insert into sentinel values(2);
select pg_advisory_xact_lock(20261207);
\o /fixture/started
select 'ready';
\o /dev/null
select pg_sleep(60);
commit;
SQL
run_client() {
  rm -f /fixture/backend /fixture/started
  psql -XAtq -v ON_ERROR_STOP=1 -f /fixture/client.sql >/fixture/client.out 2>/fixture/client.err &
  client=$!
  for attempt in $(seq 1 50); do
    if test -s /fixture/started; then break; fi
    sleep .1
  done
  test -s /fixture/started
  backend=$(tr -d '\r\n' < /fixture/backend)
  [[ "$backend" =~ ^[0-9]+$ ]]
  kill -KILL "$client"
  wait "$client" 2>/dev/null || true
}
run_client
sleep 2
test "$(psql -XAtq -c "select count(*) from pg_stat_activity where pid=$backend and state='active'")" = 1
test "$(psql -XAtq -c 'select pg_try_advisory_lock(20261207)')" = f
psql -XAtq -c "select pg_terminate_backend($backend)" >/dev/null
for attempt in $(seq 1 50); do
  test "$(psql -XAtq -c "select count(*) from pg_stat_activity where pid=$backend")" = 0 && break
  sleep .1
done
test "$(psql -XAtq -c 'select count(*) from sentinel')" = 1
ENABLE_DISCONNECT_CHECK
run_client
for attempt in $(seq 1 60); do
  test "$(psql -XAtq -c "select count(*) from pg_stat_activity where pid=$backend")" = 0 && break
  sleep .1
done
test "$(psql -XAtq -c "select count(*) from pg_stat_activity where pid=$backend")" = 0
test "$(psql -XAtq -c 'select pg_try_advisory_lock(20261207)')" = t
test "$(psql -XAtq -c 'select array_agg(n order by n) from sentinel')" = '{1}'
psql -XAtq -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
CONFIGURE_SQL
begin;
insert into sentinel values(3);
commit;
SQL
test "$(psql -XAtq -c 'select array_agg(n order by n) from sentinel')" = '{1,3}'
printf '%s\n' 'BASELINE_ORPHAN_REPRODUCED' 'DISCONNECTED_TRANSACTION_ROLLED_BACK' 'LOCK_RELEASED' 'COMMITTED_DATA_PRESERVED' 'HEALTHY_COMMIT_SUCCEEDED'
`;
  const configure=RESTORE_DISCONNECT_CHECK_SQL+';';
  const script=shell.replace('ENABLE_DISCONNECT_CHECK',
    "sed -i \"/select pg_catalog.set_config('client_connection_check_interval','0',false);/c\\"+configure+"\" /fixture/client.sql")
    .replace('CONFIGURE_SQL',configure);
  const result=spawnSync('docker',['run','-i','--pull=never','--rm','--network','none','--read-only','--user','100:101',
    '--tmpfs','/fixture:rw,mode=0700,uid=100,gid=101','--tmpfs','/tmp:rw,mode=1777','--memory','512m','--pids-limit','96',
    '--entrypoint','/bin/bash','supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed','-s'],
    {input:script,encoding:'utf8',timeout:45000,maxBuffer:65536});
  assert.equal(result.error,undefined);
  assert.equal(result.status,0,result.stderr);
  for(const marker of ['BASELINE_ORPHAN_REPRODUCED','DISCONNECTED_TRANSACTION_ROLLED_BACK','LOCK_RELEASED','COMMITTED_DATA_PRESERVED','HEALTHY_COMMIT_SUCCEEDED'])assert.ok(result.stdout.includes(marker),marker);
});

import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {reviewWeekInputs} from './regular-week-review-inventory.mjs';

const load=file=>readFileSync(new URL('../proposals/'+file+'.review.sql',import.meta.url),'utf8');
const tables=[
 ['regular-manager-hires','regular_hires','regular_hire_immutable'],
 ['regular-manager-hires','regular_hire_placements','regular_placement_immutable'],
 ['regular-week-publication','regular_week_confirmations','regular_week_immutable'],
 ['regular-week-native-authority','regular_week_native_admissions','regular_week_native_immutable'],
 ['regular-week-native-authority','regular_week_native_frames','regular_week_native_immutable'],
 ['regular-week-continuation','regular_week_continuations','regular_week_continuation_immutable'],
];
test('check exactly the six pinned new private tables',()=>{
 assert.deepEqual(reviewWeekInputs().additionalTables,tables.map(([,name])=>'custodial_coverall.'+name));
});
for(const [file,name,immutable] of tables)test(name+' has both ALWAYS guards',()=>{
 const original=load(file);
 const dynamic=file==='regular-week-native-authority';
 if(dynamic)assert.ok(original.includes("FOREACH t IN ARRAY ARRAY['regular_week_native_admissions','regular_week_native_frames'] LOOP"));
 const sql=(dynamic?original.replaceAll('%I',name):original).replace(/\s+/g,' ');
 const table='custodial_coverall.'+name;
 const fence='custodial_disaster_restore_mutation_fence';
 for(const statement of [
  'ALTER TABLE '+table+' ENABLE ROW LEVEL SECURITY',
  'CREATE TRIGGER '+fence+' BEFORE INSERT OR DELETE OR UPDATE OR TRUNCATE ON '+table+' FOR EACH STATEMENT EXECUTE FUNCTION custodial_dr.guard_application_mutation()',
  'CREATE TRIGGER '+immutable+' BEFORE UPDATE OR DELETE ON '+table+' FOR EACH ROW EXECUTE FUNCTION public.static_weekly_reject_update_delete()',
  'ALTER TABLE '+table+' ENABLE ALWAYS TRIGGER '+fence,
  'ALTER TABLE '+table+' ENABLE ALWAYS TRIGGER '+immutable,
 ])assert.equal(sql.split(statement+(dynamic?"',t);":';')).length,2,statement);
});

// Static, no connection or function execution. This proposal is not in the release package.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const sha = text => createHash('sha256').update(text).digest('hex');
const source = '20261031125902_approved_manual_native_operations.sql';
const installed = read('release/installed-source/' + source);
assert.equal(installed, read('supabase/migrations/' + source));
const original = installed.match(/CREATE OR REPLACE FUNCTION public\.static_weekly_v27_notification_plan_at\([\s\S]*?\$function\$\n(?=;)/)[0];
assert.equal(sha(original), '6cb15415e12b312bdf20276fc74dd26751d660e0691b0d8015f1457440f53e98');
const step3 = read('supabase/migrations/20261216043848_approved_manual_dated_staffing.sql');
assert.equal(sha(step3), 'eb9cb7da66050a7dd5299f3464d4967c8ebd9853f84bc63c38566b093feaaef8');
const dated = original.replace('perform custodial_coverall.require_lunch_admission_proof(',
  'perform custodial_coverall.require_current_staffing_lunch_proof(');
const step24 = read('proposals/native-manual-current-roster.review.sql').split('$definition$')[1];
const proposal = read('proposals/recurring-current-roster.review.sql');
const constant = name => proposal.split(name + " constant text := '")[1].split("'")[0];
assert.equal(sha(dated), constant('before_sha'));
assert.equal(sha(step24), constant('reader_sha'));
const inventory = read('scripts/sql/scheduler-recovery-inventory-check.review.sql')
  .split('\n').find(line => line.includes('public.static_weekly_v27_notification_plan_at('));
assert.ok(inventory.includes(sha(dated)) && inventory.includes(constant('acl_sha')));
const old = proposal.split('$old$')[1], replacement = proposal.split('$new$')[1];
assert.equal(dated.split(old).length, 2);
const review = dated.replace('roster public.daily_work_roster%rowtype;', 'roster record;').replace(old, replacement);
assert.equal(sha(review), constant('after_sha'));
assert.doesNotMatch(review, /daily_work_roster/);
assert.match(review, /from public\.static_weekly_v6_read_roster\(p_date\)/);
assert.match(review, /r\.employee_id=p_employee and r\.active is true/);
assert.match(review, /roster\.active_count<>1 or not roster\.matches_publication/);
for (const key of ['version_id','publication_id','projection_id']) assert.ok(review.includes('r.'+key+'=a.'+key));
assert.equal(review.replace(replacement, old).replace('roster record;', 'roster public.daily_work_roster%rowtype;'), dated);
assert.match(proposal, /rollback;\s*$/);
assert.doesNotMatch(proposal, /\b(commit|grant|revoke|alter|insert|delete|update)\b/i);
assert.doesNotMatch(read('scripts/scheduler-post438-source-review.mjs'), /recurring-current-roster\.review/);
console.log('Verified exact current and dated predecessors, review-only roster substitution and unchanged 24-step selection.');

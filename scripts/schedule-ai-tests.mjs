import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const scheduleApiPath = path.resolve("src/schedule-api.js");
const source = fs.readFileSync(scheduleApiPath, "utf8");
const openOwnerContractSqlPath = path.resolve("scripts/sql/check-scheduler-open-owner-contract.sql");
const exceptionContractSqlPath = path.resolve("scripts/sql/check-scheduler-exception-contract.sql");
const myScheduleSourceContractSqlPath = path.resolve("scripts/sql/check-my-schedule-source-contract.sql");
const myScheduleLiveRebalanceContractSqlPath = path.resolve("scripts/sql/check-my-schedule-live-rebalance-contract.sql");
const dailyMyScheduleMigrationPath = path.resolve("sql/2026-06-09_daily_assignment_my_schedule_page.sql");
const liveMyScheduleRebalancePath = path.resolve("sql/2026-06-30_my_schedule_live_rebalance_handoff_start_fix.sql");
const exceptionLunchGuardMigrationPath = path.resolve("sql/2026-06-10_scheduler_exception_lunch_guards.sql");
const responseOnlyStaleLunchRepairPath = path.resolve("sql/2026-06-10_repair_response_only_stale_lunch_rows.sql");
const restoreOpenOwnerRowsPath = path.resolve("sql/2026-06-10_restore_scheduler_open_owner_rows.sql");
const boundedScheduleMigrationPath = path.resolve("supabase/migrations/20260810170000_finish_offline_authority_operational_closure.sql");
const boundedScheduleMigration = fs.readFileSync(boundedScheduleMigrationPath, "utf8");
const runtimeAuthorityCorrectionPath = path.resolve("supabase/migrations/20260822170000_repair_runtime_read_and_scan_alert_authority.sql");
const runtimeAuthorityCorrection = fs.readFileSync(runtimeAuthorityCorrectionPath, "utf8");

function extractFunction(name) {
  const startToken = `function ${name}(`;
  const asyncStartToken = `async function ${name}(`;
  let start = source.indexOf(asyncStartToken);
  let asyncPrefix = start >= 0 ? "async " : "";
  if (start < 0) {
    start = source.indexOf(startToken);
  }
  if (start < 0) throw new Error(`Could not find function ${name}`);
  const signatureStart = source.indexOf("(", start);
  let cursor = signatureStart;
  let parenDepth = 0;
  while (cursor < source.length) {
    const char = source[cursor];
    if (char === "(") parenDepth += 1;
    else if (char === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        cursor += 1;
        break;
      }
    }
    cursor += 1;
  }
  const braceStart = source.indexOf("{", cursor);
  let depth = 1;
  let i = braceStart + 1;
  while (i < source.length && depth > 0) {
    const char = source[i];
    if (char === "{") depth += 1;
    else if (char === "}") depth -= 1;
    i += 1;
  }
  return `${asyncPrefix}function ${name}${source.slice(source.indexOf("(", start), i)}`;
}

const needed = [
  "buildDate",
  "normalizeLoose",
  "normalizePossibleDate",
  "timeToMinutes",
  "isProtectedAssignmentSource",
  "loadSpread",
  "canRosterEmployeeCoverAssignment",
  "buildCoverAllRebalancePlan",
  "summarizeAssignmentDiff",
  "summarizeWeekWindow",
  "buildWeekSummaryText",
  "buildAbsenceSummaryText",
  "matchLocationGroup",
  "summarizeOpenAndOverloadedGroups",
  "buildFallbackSchedulerRecommendations",
  "parsePtoReportText",
];

const context = {
  MONTH_LOOKUP: {
    january: 1, jan: 1,
    february: 2, feb: 2,
    march: 3, mar: 3,
    april: 4, apr: 4,
    may: 5,
    june: 6, jun: 6,
    july: 7, jul: 7,
    august: 8, aug: 8,
    september: 9, sept: 9, sep: 9,
    october: 10, oct: 10,
    november: 11, nov: 11,
    december: 12, dec: 12,
  },
};
vm.createContext(context);
for (const name of needed) {
  vm.runInContext(extractFunction(name), context, { filename: scheduleApiPath });
}

assert.doesNotMatch(source, /restroom[_-]?rebalance|rebalanceRestroom|restroomBalance|09:45/i,
  "no clock-based reassignment handler, option or caller");
assert.equal((source.match(/await applyLunchCoverage\(/g)||[]).length,6);
assert.doesNotMatch(source, /explicit_runtime/, "automatic scheduler ownership must have no non-Render runtime mode");
assert.match(runtimeAuthorityCorrection, /grant execute on function public\.get_setting_int\(text, integer\)[\s\S]*to custodial_application_reader/i,
  "the restricted reader must receive the pure helper required by service-date reads");
assert.match(runtimeAuthorityCorrection, /from public\.msg_get_or_create_memphis_thread\(p_msg_user_id\)/i,
  "scan alerts must reuse canonical Memphis conversation authority");
const scanAlertReplacement = runtimeAuthorityCorrection.match(/create or replace function public\.sch_get_or_create_scan_alert_thread[\s\S]*?\$function\$;/i)?.[0] || "";
assert.doesNotMatch(scanAlertReplacement, /insert into public\.msg_threads/i,
  "the scan-alert repair must not assemble a competing direct thread");

const amyPto = context.parsePtoReportText("July 30, 2026 Thursday Smith, Amy Approved");
assert.equal(amyPto.detected_rows.length, 1, "PTO parser must retain first names beginning with uppercase A");
assert.equal(amyPto.import_rows[0]?.employee_name, "Smith, Amy");
assert.throws(() => context.parsePtoReportText("February 30, 2026 Monday Smith, Amy Approved"),
  /invalid calendar date/, "An impossible report date must not approve a different day");
assert.throws(() => context.parsePtoReportText("April 31, 2026 Friday Smith, Amy Approved"),
  /invalid calendar date/);
assert.equal(context.parsePtoReportText("February 29, 2028 Tuesday Smith, Amy Approved").import_rows[0].start_date,
  "2028-02-29", "Valid leap days remain unchanged civil dates");

const mixedPto = context.parsePtoReportText([
  "July 30, 2026 Thursday Smith, Amy Approved",
  "July 31, 2026 Friday Jones, Bob Submitted",
].join("\n"));
assert.deepEqual(
  Array.from(mixedPto.detected_rows, (row) => row.employee_name),
  ["Smith, Amy", "Jones, Bob"],
  "one A-name row must not be silently dropped from a mixed PTO report",
);

assert.equal(mixedPto.kept_rows.length,1,"Submitted PTO must not become approved unavailability");
assert.equal(mixedPto.import_rows.length,1);assert.equal(mixedPto.import_rows[0].approval_status,"APPROVED");
const conflictingPto=context.parsePtoReportText([
 "July 30, 2026 Thursday Smith, Amy Approved",
 "July 30, 2026 Thursday Smith, Amy Cancelled",
].join("\n"));
assert.equal(conflictingPto.import_rows.length,0,"Conflicting status without an ordering proof must not produce an absence");
const approvalContext={normalizePossibleDate:context.normalizePossibleDate,normalizePtoEmployeeName:x=>x,PTO_GEMINI_MODEL:'fixture'};
vm.createContext(approvalContext);
vm.runInContext(extractFunction("normalizeGeminiPtoRow")+"\n"+extractFunction("chooseBestPtoParse"),approvalContext);
const unapprovedAi=approvalContext.chooseBestPtoParse({detected_rows:[],kept_rows:[],import_rows:[]},[
 {employee_name:"Amy Smith",start_date:"2026-07-30",end_date:"2026-07-30"},
]);
assert.equal(unapprovedAi.import_rows.length,0,"An AI extraction cannot establish approval");
assert.equal(unapprovedAi.review_rows[0].approval_verified,false);
const aiFallbackContext = {
  parsePtoReportText() { throw new Error("No PTO rows were detected in the report text."); },
  shouldUseGeminiForPto() { return true; },
  async tryGeminiParsePtoReportText() {
    return { ok: true, rows: [{ employee_name: "Amy Smith", start_date: "2026-07-30", end_date: "2026-07-30" }] };
  },
  chooseBestPtoParse(local, rows) { return { ...local, import_rows: rows, provider: "gemini" }; },
};
vm.createContext(aiFallbackContext);
vm.runInContext(extractFunction("aiParsePtoReportText"), aiFallbackContext, { filename: scheduleApiPath });
const aiFallbackPto = await aiFallbackContext.aiParsePtoReportText("unrecognized but non-empty PTO report layout");
assert.equal(aiFallbackPto.provider, "gemini", "AI PTO parsing must remain reachable when the local parser detects no rows");
assert.equal(aiFallbackPto.import_rows.length, 1);

assert.equal(context.normalizePossibleDate("May 14, 2026"), "2026-05-14");
assert.equal(context.normalizePossibleDate("May 14 2026"), "2026-05-14");
assert.equal(context.normalizePossibleDate("14 May 2026"), "2026-05-14");
assert.equal(context.normalizePossibleDate("05/14/2026"), "2026-05-14");

assert.equal(context.timeToMinutes("09:45:00"), 585);

const staticRestoreSqlStart = source.indexOf("async function restoreStaticOwnersForDate");
const staticRestoreSqlEnd = source.indexOf("function addDaysToIsoDate", staticRestoreSqlStart);
const staticRestoreSql = source.slice(staticRestoreSqlStart, staticRestoreSqlEnd);
assert.match(staticRestoreSql, /runCommand\("restore_static_schedule_owners"/, "static owner restore must use its bounded command");
const boundedStaticRestore = boundedScheduleMigration.match(/elsif v_command = 'restore_static_schedule_owners' then[\s\S]*?return jsonb_build_object\('ok',true\);/)?.[0] || "";
assert.match(boundedStaticRestore, /coalesce\(dsa\.coverage_purpose,''\)<>'lunch_coverage'/, "static owner restore must never overwrite generated lunch coverage rows");
const dwrJoinBlock = (boundedStaticRestore.match(/join public\.daily_work_roster dwr[\s\S]*?(?=\n\s+where dsa\.service_date)/) || [""])[0];
assert.match(boundedStaticRestore, /where dsa\.service_date=v_date and dwr\.shift_start<=dsa\.coverage_start/, "static owner restore must verify the owner is on shift at the row start in WHERE, not JOIN ON");
assert.doesNotMatch(dwrJoinBlock, /on[\s\S]*?dsa\./, "Postgres UPDATE target alias dsa must not be referenced inside FROM JOIN ON clauses");
assert.match(boundedStaticRestore, /ct\.coverage_start=dsa\.coverage_start/, "static owner restore must only touch unsplit original template rows");
assert.match(boundedStaticRestore, /not\s+public\.sch_is_employee_location_group_restricted\(ct\.assigned_employee_id,ct\.location_group_id,/i, "static owner restore must not restore restricted employee/location pairings such as Kathy east of Tropical Birds");

assert.equal(fs.existsSync(openOwnerContractSqlPath), true, "open-owner SQL contract probe must exist");
const openOwnerContractSql = fs.readFileSync(openOwnerContractSqlPath, "utf8");
assert.match(openOwnerContractSql.trimStart(), /^select\s+\*/i, "open-owner contract must start with SELECT for the Memphis read-only SQL layer");
assert.match(openOwnerContractSql, /daily_schedule_assignments/i, "open-owner contract must inspect daily assignments");
assert.match(openOwnerContractSql, /status\s*=\s*'OPEN'/i, "open-owner contract must catch OPEN rows");
assert.match(openOwnerContractSql, /assigned_employee_id\s+is\s+null/i, "open-owner contract must catch missing owners");
assert.match(openOwnerContractSql, /deep_clean/i, "open-owner contract must cover normal deep-clean work");
assert.match(openOwnerContractSql, /late_coverage/i, "open-owner contract must cover active late coverage rows");

assert.equal(fs.existsSync(exceptionContractSqlPath), true, "exception SQL contract probe must exist");
const exceptionContractSql = fs.readFileSync(exceptionContractSqlPath, "utf8");
assert.match(exceptionContractSql.trimStart(), /^select\s+\*/i, "exception contract must start with SELECT for the Memphis read-only SQL layer");
assert.match(exceptionContractSql, /PRIMATE_CANYON/, "exception contract must cover Primate Canyon response-only rule");
assert.match(exceptionContractSql, /CAT_COUNTRY/, "exception contract must cover Cat Country response-only rule");
assert.match(exceptionContractSql, /GIFT_SHOP/, "exception contract must cover gift shop reminder-only rules");
assert.match(exceptionContractSql, /HERPETARIUM/, "exception contract must cover Herpetarium Wednesday rule");
assert.match(exceptionContractSql, /coalesce\(dsa\.coverage_purpose,\s*'area_owner'\)/i, "exception contract must treat null coverage_purpose as area_owner normal work");

assert.equal(fs.existsSync(exceptionLunchGuardMigrationPath), true, "exception lunch guard migration must exist");
const exceptionLunchGuardMigrationSql = fs.readFileSync(exceptionLunchGuardMigrationPath, "utf8");
assert.match(exceptionLunchGuardMigrationSql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.sch_apply_lunch_coverage/i, "exception lunch guard migration must replace sch_apply_lunch_coverage");
assert.match(exceptionLunchGuardMigrationSql, /coverage_purpose,\s*''\)\s+not\s+in\s*\(\s*'lunch_coverage'\s*,\s*'reminder'\s*,\s*'response_only'\s*\)/i, "lunch coverage must exclude lunch, reminder, and response-only rows before splitting");
assert.match(exceptionLunchGuardMigrationSql, /group_code\s+not\s+in\s*\(\s*'PRIMATE_CANYON'\s*,\s*'CAT_COUNTRY'\s*\)/i, "lunch coverage must exclude response-only/no-clean groups before splitting");
assert.match(exceptionLunchGuardMigrationSql, /group_code\s+not\s+like\s+'%GIFT_SHOP%'/i, "lunch coverage must exclude gift shop reminder groups before splitting");
assert.doesNotMatch(exceptionLunchGuardMigrationSql, /^\s*begin\s*;/im, "function migration must not use explicit transaction control inside run_sql_migration");
assert.doesNotMatch(exceptionLunchGuardMigrationSql, /^\s*commit\s*;/im, "function migration must not use explicit transaction control inside run_sql_migration");

assert.equal(fs.existsSync(responseOnlyStaleLunchRepairPath), true, "exact response-only stale lunch repair SQL must exist");
const responseOnlyStaleLunchRepairSql = fs.readFileSync(responseOnlyStaleLunchRepairPath, "utf8");
assert.match(responseOnlyStaleLunchRepairSql, /target\(assignment_id, service_date, group_code, segment_number, coverage_start, coverage_end, coverage_purpose, source_type, keep_row\)/i, "response-only repair must be exact-row targeted");
assert.match(responseOnlyStaleLunchRepairSql, /g\.target_count\s*=\s*12[\s\S]*g\.eligible_count\s*=\s*12[\s\S]*g\.eligible_keeper_count\s*=\s*4[\s\S]*g\.valid_group_count\s*=\s*4/i, "response-only repair must gate updates/deletes on exact expected counts");
assert.match(responseOnlyStaleLunchRepairSql, /normalized_count\s*=\s*4[\s\S]*deleted_count\s*=\s*8[\s\S]*deleted_lunch_count\s*=\s*4/i, "response-only repair must error unless exact update/delete counts match");
assert.match(responseOnlyStaleLunchRepairSql, /coverage_purpose\s*=\s*'response_only'/i, "response-only repair must normalize kept rows to response_only");
assert.doesNotMatch(responseOnlyStaleLunchRepairSql, /'late_coverage'/, "response-only repair must not target late_coverage rows");
assert.match(responseOnlyStaleLunchRepairSql, /dsa\.source_type\s+not\s+ilike\s+'%manual%'[\s\S]*dsa\.source_type\s+not\s+ilike\s+'%manager%'[\s\S]*dsa\.source_type\s+not\s+ilike\s+'%override%'/i, "response-only repair must avoid manual/manager/override rows");

for (const [label, sql] of [
  ["exception lunch guard migration", exceptionLunchGuardMigrationSql],
  ["response-only stale lunch repair", responseOnlyStaleLunchRepairSql],
]) {
  assert.doesNotMatch(sql, /^\s*begin\s*;/im, `${label} must not use explicit BEGIN inside run_sql_migration`);
  assert.doesNotMatch(sql, /^\s*commit\s*;/im, `${label} must not use explicit COMMIT inside run_sql_migration`);
}

assert.equal(fs.existsSync(restoreOpenOwnerRowsPath), true, "open-owner restore SQL must exist");
const restoreOpenOwnerRowsSql = fs.readFileSync(restoreOpenOwnerRowsPath, "utf8");
assert.match(restoreOpenOwnerRowsSql, /exact assignment IDs only/i, "open-owner restore must document exact-ID scope");
assert.match(restoreOpenOwnerRowsSql, /and \(select n from eligible_count\) = 3/i, "open-owner restore update must require exactly 3 eligible targets");
assert.match(restoreOpenOwnerRowsSql, /not public\.sch_is_employee_location_group_restricted/i, "open-owner restore must verify desired owners are not restricted");
assert.match(restoreOpenOwnerRowsSql, /else 1 \/ \(\(select n from updated_count\) - \(select n from updated_count\)\)/i, "open-owner restore must error and roll back if exactly 3 rows are not updated");

assert.equal(fs.existsSync(dailyMyScheduleMigrationPath), true, "daily-assignment-backed My Schedule migration must exist");
const dailyMyScheduleMigrationSql = fs.readFileSync(dailyMyScheduleMigrationPath, "utf8");
assert.match(dailyMyScheduleMigrationSql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.sch_employee_my_schedule_page/i, "My Schedule migration must replace sch_employee_my_schedule_page");
assert.match(dailyMyScheduleMigrationSql, /daily_schedule_assignments|sch_get_daily_schedule_with_purpose/i, "My Schedule migration must use daily assignments as source of truth");
assert.doesNotMatch(dailyMyScheduleMigrationSql, /from\s+public\.coverage_templates/i, "My Schedule page must not be template-backed");
assert.match(dailyMyScheduleMigrationSql, /assigned_employee_id\s*=\s*p_employee_id/i, "My Schedule migration must filter daily rows to the requested employee only");
assert.match(dailyMyScheduleMigrationSql, /lunch_coverage/i, "My Schedule migration must include lunch coverage rows");
assert.match(dailyMyScheduleMigrationSql, /late_coverage/i, "My Schedule migration must include Michael afternoon-call late coverage rows");
const myDaySummaryRouteStart = source.indexOf('router.get("/my-day-summary"');
const myDaySummaryRouteEnd = source.indexOf('router.get("/my-schedule"', myDaySummaryRouteStart);
const myDaySummaryRouteSource = source.slice(myDaySummaryRouteStart, myDaySummaryRouteEnd);
assert.match(myDaySummaryRouteSource, /sch_employee_my_schedule_page/, "/my-day-summary must use sch_employee_my_schedule_page as its source");
const myScheduleRouteStart = source.indexOf('router.get("/my-schedule"');
const myScheduleRouteEnd = source.indexOf('router.get("/settings\/close-time"', myScheduleRouteStart);
const myScheduleRouteSource = source.slice(myScheduleRouteStart, myScheduleRouteEnd);
assert.match(myScheduleRouteSource, /sch_employee_my_schedule_page/, "/my-schedule must use sch_employee_my_schedule_page as its source");
assert.equal(fs.existsSync(myScheduleSourceContractSqlPath), true, "My Schedule source-of-truth SQL contract probe must exist");
const myScheduleSourceContractSql = fs.readFileSync(myScheduleSourceContractSqlPath, "utf8");
assert.match(myScheduleSourceContractSql.trimStart(), /^select\s+\*/i, "My Schedule source contract must start with SELECT for the Memphis read-only SQL layer");
assert.match(myScheduleSourceContractSql, /sch_employee_my_schedule_page/i, "My Schedule source contract must exercise sch_employee_my_schedule_page");
assert.match(myScheduleSourceContractSql, /daily_schedule_assignments/i, "My Schedule source contract must compare against daily assignments");
assert.match(myScheduleSourceContractSql, /my_schedule_missing_michael_late_coverage/i, "My Schedule source contract must catch missing Michael late coverage");
assert.match(myScheduleSourceContractSql, /my_schedule_leaked_unowned_morning_item/i, "My Schedule source contract must catch unowned item leakage");
assert.equal(fs.existsSync(myScheduleLiveRebalanceContractSqlPath), true, "current-now live rebalance SQL contract probe must exist");
const myScheduleLiveRebalanceContractSql = fs.readFileSync(myScheduleLiveRebalanceContractSqlPath, "utf8");
assert.match(myScheduleLiveRebalanceContractSql.trimStart(), /^select\s+\*/i, "live rebalance contract must start with SELECT for the Memphis read-only SQL layer");
assert.match(myScheduleLiveRebalanceContractSql, /first_clockout/i, "live rebalance contract must probe the first clock-out cohort");
assert.match(myScheduleLiveRebalanceContractSql, /second_clockout/i, "live rebalance contract must probe the second clock-out cohort");
assert.match(myScheduleLiveRebalanceContractSql, /single_remaining/i, "live rebalance contract must probe the single-remaining-employee scenario");
assert.match(myScheduleLiveRebalanceContractSql, /after_final_clockout/i, "live rebalance contract must probe the post-shift empty-state scenario");
assert.match(myScheduleLiveRebalanceContractSql, /my_schedule_clocked_out_employee_still_has_items/i, "live rebalance contract must catch clocked-out employees still showing items");
assert.match(myScheduleLiveRebalanceContractSql, /my_schedule_missing_carry_forward_group/i, "live rebalance contract must catch missing carry-forward coverage");
assert.match(myScheduleLiveRebalanceContractSql, /my_schedule_duplicate_carry_forward_group/i, "live rebalance contract must catch duplicate carry-forward ownership");
assert.match(myScheduleLiveRebalanceContractSql, /my_schedule_after_final_clockout_still_has_items/i, "live rebalance contract must catch fabricated owners after the final shift ends");
assert.match(myScheduleLiveRebalanceContractSql, /my_schedule_carry_forward_start_time_drift/i, "live rebalance contract must catch drifting carry-forward start times");
assert.match(myScheduleLiveRebalanceContractSql, /owner_shift_end/i, "live rebalance contract must derive expected handoff start times from the source owner shift end");
assert.equal(fs.existsSync(liveMyScheduleRebalancePath), true, "current-now My Schedule rebalance migration must exist");
const liveMyScheduleRebalanceSql = fs.readFileSync(liveMyScheduleRebalancePath, "utf8");
assert.match(liveMyScheduleRebalanceSql, /create or replace function public\.sch_employee_my_schedule_page/i, "current-now My Schedule rebalance migration must replace sch_employee_my_schedule_page");
assert.match(liveMyScheduleRebalanceSql, /dsa\.coverage_start <= v_local_time\s+and dsa\.coverage_end > v_local_time/i, "current-now My Schedule rebalance must filter direct rows to items active right now");
assert.match(liveMyScheduleRebalanceSql, /sch_get_coverage_candidates\(p_service_date, rec\.location_group_id, v_local_time, v_close_time\)/i, "current-now My Schedule rebalance must use coverage candidate scoring for carry-forward ownership");
assert.match(liveMyScheduleRebalanceSql, /owns all carry-forward areas/i, "current-now My Schedule rebalance must document the single-remaining-employee fallback rule");
assert.match(liveMyScheduleRebalanceSql, /if v_active_count = 1 then[\s\S]*v_active_employee_ids\[1\]/i, "current-now My Schedule rebalance must implement the single-remaining-employee fallback branch");
assert.match(liveMyScheduleRebalanceSql, /if v_local_time >= v_cutover and v_local_time < v_close_time and v_active_count > 0 and v_employee_active_now then/i, "current-now My Schedule rebalance must only fabricate carry-forward ownership while someone is actually still on shift");
assert.match(liveMyScheduleRebalanceSql, /owner_shift_end/i, "current-now My Schedule rebalance must track the source owner's shift end for stable carry-forward start times");
assert.match(liveMyScheduleRebalanceSql, /'coverage_start',\s*to_char\(greatest\(v_cutover,\s*coalesce\(rec\.owner_shift_end,\s*v_local_time\)\),\s*'HH12:MI AM'\)/i, "current-now My Schedule rebalance must anchor carry-forward start times to the clock-out handoff, not the page refresh minute");

const manualAbsencePublishStart = source.indexOf('router.post("/manual-absences/publish"');
const manualAbsencePublishEnd = source.indexOf('router.post("/manual-absences/return"', manualAbsencePublishStart);
const manualAbsencePublishSource = source.slice(manualAbsencePublishStart, manualAbsencePublishEnd);
assert.match(manualAbsencePublishSource, /runCommand\("manual_absence_publish"/, "manual absence publish must use its bounded command");
const boundedManualAbsencePublish = boundedScheduleMigration.match(/elsif v_command = 'manual_absence_publish' then[\s\S]*?return jsonb_build_object\('ok',true\);/)?.[0] || "";
assert.match(boundedManualAbsencePublish, /set active=dao\.employee_id=any\(coalesce\(array\(select jsonb_array_elements_text/, "manual absence publish must reactivate existing selected rows instead of inserting duplicates");
assert.doesNotMatch(boundedManualAbsencePublish, /and y\.active = true/, "manual absence insert existence check must include inactive rows to avoid unique-key retries");
assert.match(manualAbsencePublishSource, /publishCoverAllSlotsForDate\(serviceDate, requestedCoverAllSlots, \{ regenerate: false, restoreStatic: false, rebalance: false \}\)/, "manual absence publish must add CoverAll roster slots without a second full regeneration before final absence application");
assert.match(manualAbsencePublishSource, /coverallPlan = await applyCoverAllPlan\(serviceDate, coverallPlan\);[\s\S]*coverallBalanceResult[\s\S]*await rebalanceCoverAllAssignments\(serviceDate\)/, "manual absence publish must run final CoverAll rebalance after applying second-and-later absence CoverAll workload");
assert.match(manualAbsencePublishSource, /coverall_balance_result: coverallBalanceResult/, "manual absence publish response must expose the final CoverAll rebalance proof");

const coverAllPlan = context.buildCoverAllRebalancePlan([
  { assignment_id: "early-west", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "West Entry", coverage_start: "08:00:00", coverage_end: "09:45:00", load_points: 4, source_type: "coverage_template" },
  { assignment_id: "mid-primate", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "Primate", coverage_start: "10:00:00", coverage_end: "12:00:00", load_points: 4, source_type: "coverage_template" },
  { assignment_id: "late-route", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "South Route", coverage_start: "12:00:00", coverage_end: "15:00:00", load_points: 6, source_type: "coverage_template" },
  { assignment_id: "late-east", assigned_employee_id: "employee-b", assigned_employee_name: "Blair", group_name: "East End", coverage_start: "12:00:00", coverage_end: "15:00:00", load_points: 4, source_type: "coverage_template" },
], [
  { employee_id: "employee-a", employee_name: "Alex", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "employee-b", employee_name: "Blair", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "coverall-1", employee_name: "CoverAll 1", employee_code: "COVERALL_01", shift_start: "08:00:00", shift_end: "16:00:00" },
  { employee_id: "coverall-2", employee_name: "CoverAll 2", employee_code: "COVERALL_02", shift_start: "08:00:00", shift_end: "16:00:00" },
], ["coverall-1", "coverall-2"]);
assert.equal(coverAllPlan.applied, true);
assert.equal(coverAllPlan.reason, "coverall_rebalanced");
assert.equal(coverAllPlan.initial_loads["employee-a"], 14);
assert.equal(coverAllPlan.initial_loads["coverall-1"], 0);
assert.equal(coverAllPlan.moves.length, 2, "coverall rebalance should distribute work across added CoverAll helpers");
assert.deepEqual(Object.values(coverAllPlan.loads).sort((a, b) => a - b), [4, 4, 4, 6]);

const earlyCoverAllPlan = context.buildCoverAllRebalancePlan([
  { assignment_id: "early-west", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "West Entry", coverage_start: "08:00:00", coverage_end: "09:45:00", load_points: 4, source_type: "coverage_template" },
  { assignment_id: "late-route", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "South Route", coverage_start: "12:00:00", coverage_end: "15:00:00", load_points: 6, source_type: "coverage_template" },
  { assignment_id: "late-east", assigned_employee_id: "employee-b", assigned_employee_name: "Blair", group_name: "East End", coverage_start: "12:00:00", coverage_end: "15:00:00", load_points: 4, source_type: "coverage_template" },
], [
  { employee_id: "employee-a", employee_name: "Alex", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "employee-b", employee_name: "Blair", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "coverall-early", employee_name: "CoverAll Early", employee_code: "COVERALL_01", shift_start: "08:00:00", shift_end: "10:00:00" },
], ["coverall-early"]);
assert.equal(earlyCoverAllPlan.applied, true);
assert.equal(earlyCoverAllPlan.moves.length, 1);
assert.equal(earlyCoverAllPlan.moves[0].assignment_id, "early-west", "coverall rebalance must consider early non-restroom work when it fits the added helper's shift");

const protectedCoverAllPlan = context.buildCoverAllRebalancePlan([
  { assignment_id: "manager-fixed", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "VIP Route", coverage_start: "09:00:00", coverage_end: "11:00:00", load_points: 8, source_type: "manager_override" },
  { assignment_id: "regular", assigned_employee_id: "employee-a", assigned_employee_name: "Alex", group_name: "General Route", coverage_start: "11:00:00", coverage_end: "13:00:00", load_points: 4, source_type: "coverage_template" },
  { assignment_id: "support", assigned_employee_id: "employee-b", assigned_employee_name: "Blair", group_name: "Support Route", coverage_start: "11:00:00", coverage_end: "13:00:00", load_points: 2, source_type: "coverage_template" },
], [
  { employee_id: "employee-a", employee_name: "Alex", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "employee-b", employee_name: "Blair", shift_start: "05:00:00", shift_end: "15:00:00" },
  { employee_id: "coverall-1", employee_name: "CoverAll 1", employee_code: "COVERALL_01", shift_start: "08:00:00", shift_end: "16:00:00" },
], ["coverall-1"]);
assert.equal(protectedCoverAllPlan.applied, true);
assert.equal(protectedCoverAllPlan.moves.length, 1);
assert.equal(protectedCoverAllPlan.moves[0].assignment_id, "regular", "coverall rebalance must preserve manager/manual override assignments");

const weekSummary = context.summarizeWeekWindow([
  { service_date: "2026-05-14", ready: true, assignment_count: 10, roster_count: 11 },
  { service_date: "2026-05-15", ready: false, assignment_count: 0, roster_count: 0 },
  { service_date: "2026-05-16", ready: true, assignment_count: 7, roster_count: 9 },
]);
assert.equal(weekSummary.ready_days, 2);
assert.equal(weekSummary.missing_days, 1);
assert.deepEqual(Array.from(weekSummary.missing_dates), ["2026-05-15"]);

const weekSummaryText = context.buildWeekSummaryText({
  serviceDate: "2026-05-14",
  days: 3,
  windowRows: [
    { service_date: "2026-05-14", ready: true, assignment_count: 10, roster_count: 11 },
    { service_date: "2026-05-15", ready: false, assignment_count: 0, roster_count: 0 },
    { service_date: "2026-05-16", ready: true, assignment_count: 7, roster_count: 9 },
  ],
  autoGeneration: { running: false, last_completed_at: "2026-05-14T10:00:00Z", last_window_start: "2026-05-14", generated_days: 1 },
});
assert.match(weekSummaryText, /2 of 3 visible days are ready/i);
assert.match(weekSummaryText, /Missing days: 2026-05-15/i);

const diff = context.summarizeAssignmentDiff({
  removed_assignments: [{ group_name: "West Entry", employee_name: "Alex Stone" }],
  reassigned_assignments: [{ group_name: "Primate", assigned_employee_name: "Jamie Reed", employee_id: "123e4567-e89b-12d3-a456-426614174000" }],
  open_segments: [{ group_name: "Aquarium" }],
  overload_warnings: ["High load on Jamie Reed"],
}, { absentEmployeeIds: [] });
assert.equal(diff.counts.removed_assignments, 1);
assert.equal(diff.counts.reassigned_assignments, 1);
assert.equal(diff.counts.open_segments, 1);
assert.deepEqual(Array.from(diff.changed_groups).sort(), ["Aquarium", "Primate", "West Entry"].sort());

const absenceSummaryText = context.buildAbsenceSummaryText({
  removed_assignments: [{ group_name: "West Entry", employee_name: "Alex Stone" }],
  reassigned_assignments: [{ group_name: "Primate", assigned_employee_name: "Jamie Reed", employee_id: "123e4567-e89b-12d3-a456-426614174000" }],
  open_segments: [{ group_name: "Aquarium" }],
  overload_warnings: ["High load on Jamie Reed"],
  effective_absent_employee_ids: [],
}, { generated_before_preview: true }, "2026-05-14");
assert.match(absenceSummaryText, /auto-generated before previewing absences/i);
assert.match(absenceSummaryText, /1 assignments would be removed/i);
assert.match(boundedStaticRestore, /source_type,''\) not ilike '%manual%'/i, "manager/manual overrides must survive static owner restore");
assert.match(boundedStaticRestore, /source_type,''\) not ilike '%override%'/i, "explicit override assignments must not be overwritten by static restore");
assert.match(boundedStaticRestore, /source_type,''\) not ilike '%manager%'/i, "manager overrides must not be overwritten by static restore");

const matchedGroup = context.matchLocationGroup([
  { group_name: "Primate", group_code: "PRI", included_locations: ["Primate House"] },
  { group_name: "West Entry", group_code: "WEST", included_locations: ["Front Gate"] },
], "primate house");
assert.equal(matchedGroup.group_name, "Primate");

const groupSummaries = context.summarizeOpenAndOverloadedGroups([
  { location_group_id: "1", group_name: "West Entry", group_code: "WEST", assigned_employee_name: "", status: "OPEN", load_points: 20 },
  { location_group_id: "1", group_name: "West Entry", group_code: "WEST", assigned_employee_name: "Alex", status: "ASSIGNED", load_points: 10 },
  { location_group_id: "2", group_name: "Primate", group_code: "PRI", assigned_employee_name: "Jamie", status: "ASSIGNED", load_points: 19 },
]);
assert.equal(groupSummaries.length, 2);
const fallbackRecs = context.buildFallbackSchedulerRecommendations({ serviceDate: "2026-05-14", groupSummaries, userPrompt: "What should we fix first?" });
assert.equal(fallbackRecs.provider, "rule-based");
assert.equal(Array.isArray(fallbackRecs.recommendations), true);
assert.match(fallbackRecs.summary, /2026-05-14|Request considered/i);

console.log(JSON.stringify({ ok: true, schedule_ai_tests: "passed" }, null, 2));

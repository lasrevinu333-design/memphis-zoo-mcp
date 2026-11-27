#!/usr/bin/env node
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const DEFAULT_API_BASE = 'https://memphis-zoo-mcp.onrender.com/messaging-api';
const DEFAULT_MANAGER_DEVICE = 'KIOSK_01';
const DEFAULT_INTERVAL_SECONDS = 60;
const SERVICE_DATE = '2026-06-11';

export const LEADERSHIP_DEMO_PLAN = [
  {
    sequence: 1,
    device_id: 'KIOSK_03',
    employee_name: 'Jennifer Sheffield',
    kind: 'location_status',
    label: 'leadership restroom overdue notification',
    status_code: 'overdue',
    form_type: 'restroom',
    group_code: 'EAST_ADMIN',
    group_name: 'East Admin',
    location_code: 'EADW',
    location_name: "East Admin Women's Restroom",
    body: "Jennifer, demo assigned location alert: East Admin Women's Restroom is overdue on your route."
  },
  {
    sequence: 2,
    device_id: 'KIOSK_08',
    employee_name: 'Clayton Jones',
    kind: 'location_status',
    label: 'leadership restroom due soon notification',
    status_code: 'due_soon',
    form_type: 'restroom',
    group_code: 'WEST_ADMIN',
    group_name: 'West Admin',
    location_code: 'WAUM',
    location_name: "West Admin Upstairs Men's Restroom",
    body: "Clayton, demo assigned location alert: West Admin Upstairs Men's Restroom is due soon on your route."
  }
];

export const DEMO_PLAN = [
  {
    sequence: 1,
    device_id: 'KIOSK_02',
    employee_name: 'Alijah Collins',
    kind: 'direct_message',
    label: 'normal message notification',
    body: 'Alijah, demo message notification: this is how an Ops Manager message will alert on your phone. Please press Dismiss after you hear it.'
  },
  {
    sequence: 2,
    device_id: 'KIOSK_04',
    employee_name: 'Tammy Miller',
    kind: 'event_reminder',
    label: 'event notification',
    event_name: 'Expo custodial system demo',
    location_name: 'Expo',
    body: 'Tammy, event reminder demo: Expo custodial system demo is scheduled today. Please check the event location and your assigned coverage.'
  },
  {
    sequence: 3,
    device_id: 'KIOSK_06',
    employee_name: 'Kinnaye Peete',
    kind: 'location_status',
    label: 'restroom overdue notification',
    status_code: 'overdue',
    form_type: 'restroom',
    group_code: 'COURTYARD_RESTROOMS',
    group_name: 'Courtyard Restrooms',
    location_code: 'COURTYARD_RESTROOMS',
    location_name: 'Courtyard Restrooms',
    body: 'Kinnaye, demo assigned location alert: Courtyard Restrooms are overdue on your route.'
  },
  {
    sequence: 4,
    device_id: 'KIOSK_07',
    employee_name: 'Kathy Phelps',
    kind: 'location_status',
    label: 'exhibit or area due soon notification',
    status_code: 'due_soon',
    form_type: 'exhibit',
    group_code: 'EXPO',
    group_name: 'Expo',
    location_code: 'EXPO',
    location_name: 'Expo',
    body: 'Kathy, demo assigned area alert: Expo is due soon on your route.'
  },
  {
    sequence: 5,
    device_id: 'KIOSK_09',
    employee_name: 'Markiesha Warren',
    kind: 'location_status',
    label: 'exhibit overdue notification',
    status_code: 'overdue',
    form_type: 'exhibit',
    group_code: 'TETON',
    group_name: 'Teton',
    location_code: 'TETON',
    location_name: 'Teton',
    body: 'Markiesha, demo assigned area alert: Teton is overdue on your route.'
  },
  {
    sequence: 6,
    device_id: 'KIOSK_10',
    employee_name: 'Sherita Wilbon',
    kind: 'location_status',
    label: 'second exhibit due soon notification',
    status_code: 'due_soon',
    form_type: 'exhibit',
    group_code: 'ZAMBEZI',
    group_name: 'Zambezi',
    location_code: 'ZAMBEZI',
    location_name: 'Zambezi',
    body: 'Sherita, demo assigned area alert: Zambezi is due soon on your route.'
  },
  {
    sequence: 7,
    device_id: 'KIOSK_05',
    employee_name: 'Daniel Morgan',
    kind: 'location_status',
    label: 'restroom due soon notification',
    status_code: 'due_soon',
    form_type: 'restroom',
    group_code: 'SPLASH_PAD_RESTROOMS',
    group_name: 'Splash Pad Restrooms',
    location_code: 'SPLASH_PAD_RESTROOMS',
    location_name: 'Splash Pad Restrooms',
    body: 'Daniel, demo assigned location alert: Splash Pad Restrooms are due soon on your route.'
  }
];

function uniqueList(values = []) {
  return [...new Set(values.map((value) => String(value || '').trim()).filter(Boolean))];
}

export function buildRunPlan({ skip = [], includeLeadershipDemo = false } = {}) {
  const skipSet = new Set(uniqueList(skip));
  const sourcePlan = includeLeadershipDemo ? [...LEADERSHIP_DEMO_PLAN, ...DEMO_PLAN] : DEMO_PLAN;
  return sourcePlan
    .filter((item) => !skipSet.has(item.device_id) && !skipSet.has(item.employee_name))
    .map((item, index) => ({ ...item, sequence: index + 1 }));
}

function parseArgs(argv) {
  const args = {
    apiBase: process.env.MEMPHIS_MESSAGING_API_BASE || DEFAULT_API_BASE,
    managerDevice: DEFAULT_MANAGER_DEVICE,
    intervalSeconds: DEFAULT_INTERVAL_SECONDS,
    dryRun: true,
    send: false,
    verifyTargets: false,
    json: false,
    skip: [],
    includeLeadershipDemo: false,
    runId: `custodial-demo-${new Date().toISOString().replace(/[:.]/g, '-')}`,
    help: false
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    if (arg === '--help' || arg === '-h') args.help = true;
    else if (arg === '--json') args.json = true;
    else if (arg === '--api-base') args.apiBase = next();
    else if (arg === '--manager-device') args.managerDevice = next();
    else if (arg === '--interval-seconds') args.intervalSeconds = Number(next());
    else if (arg === '--skip') args.skip.push(...String(next() || '').split(','));
    else if (arg === '--skip-daniel') args.skip.push('KIOSK_05');
    else if (arg === '--include-leadership-demo') args.includeLeadershipDemo = true;
    else if (arg === '--run-id') args.runId = next();
    else if (arg === '--verify-targets') args.verifyTargets = true;
    else if (arg === '--send' || arg === '--live' || arg === '--start') { args.send = true; args.dryRun = false; }
    else if (arg === '--dry-run') { args.dryRun = true; args.send = false; }
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!Number.isFinite(args.intervalSeconds) || args.intervalSeconds < 0) {
    throw new Error('--interval-seconds must be a non-negative number.');
  }
  args.skip = uniqueList(args.skip);
  return args;
}

function printHelp() {
  console.log(`Memphis Zoo Thursday custodial notification presentation runner

Safe dry run, no sends:
  node scripts/thursday-notification-presentation.mjs --json

Historical presentation transport is retired. The plan can be previewed locally.

Historical leadership demo including Jennifer and Clayton:
  node scripts/thursday-notification-presentation.mjs --include-leadership-demo --verify-targets --json

Skip Daniel if PTO/attendance changes, or leave him last by default:
  node scripts/thursday-notification-presentation.mjs --dry-run --skip-daniel

Default targets are intentionally limited to KIOSK_02, KIOSK_04, KIOSK_05, KIOSK_06, KIOSK_07, KIOSK_09, KIOSK_10.
Default excluded: Ops Manager/KIOSK_01, Michael/KIOSK_03, Karen/KIOSK_08.
Leadership demo adds KIOSK_03 as Jennifer Sheffield and KIOSK_08 as Clayton Jones; Ops Manager/KIOSK_01 remains excluded.
`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  if (args.send || args.verifyTargets) {
    throw new Error('The historical presentation is preview-only. Its original Messenger transport and assignment authority have been retired.');
  }

  const plan = buildRunPlan({ skip: args.skip, includeLeadershipDemo: args.includeLeadershipDemo });
  const excluded = args.includeLeadershipDemo
    ? ['Ops Manager/KIOSK_01']
    : ['Ops Manager/KIOSK_01', 'Michael McWright/KIOSK_03', 'Karen Robinson/KIOSK_08'];
  const output = {
    ok: true,
    dry_run: args.dryRun,
    send: args.send,
    api_base: args.apiBase,
    manager_device: args.managerDevice,
    interval_seconds: args.intervalSeconds,
    run_id: args.runId,
    leadership_demo_included: args.includeLeadershipDemo,
    excluded,
    skipped: args.skip,
    plan
  };

  if (args.json) console.log(JSON.stringify(output, null, 2));
  else {
    console.log(`Historical preview. ${plan.length} presentation messages.`);
    for (const item of plan) console.log(`${item.sequence}. ${item.device_id} ${item.employee_name} — ${item.label}`);
  }
}

const invokedPath = process.argv[1] ? fileURLToPath(import.meta.url) === process.argv[1] : false;
if (invokedPath) {
  main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exitCode = 1;
  });
}

import {beforeTeton438} from '../teton438-source-history.mjs';
// Static-test view of the shell executed in the current rehearsal step.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';

const digest = value => createHash('sha256').update(value).digest('hex');
const include = '          source scripts/prepare-backup-rehearsal-context.sh\n';

// Historical-only inverse for the exact reviewed production gate. Current
// workflow tests below expand the actual shell, with the new review intact.
const reviewVersions = [
  [
    "ada7a660614c1050e6a584743086d703d83744cf444fcdb2251d4b9b6e326837",
    "c7dcbc826aaff196b5b2c9f5bd0e71789cd0440146f6896b63d7ead994fb6d9d",
    [
      [
        34,
        35,
        "        description: Verify four exact SQL changes and rollback on signed backup 47982306332\n"
      ],
      [
        40,
        41,
        "        description: Exact candidate commit for the four-SQL rehearsal\n"
      ],
      [
        46,
        47,
        "        description: Apply the four SQL changes only after a successful signed 429 rehearsal\n"
      ],
      [
        50,
        56,
        ""
      ],
      [
        86,
        88,
        "      ${{ (!inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_rollback' && inputs.rehearsal_scope != 'inspection_release' && inputs.rehearsal_scope != 'inspection_readback_diagnostic') ||\n"
      ],
      [
        95,
        96,
        "       !inputs.private_current428_forward_capture && !inputs.private_context_cost_diagnostic_only) }}\n"
      ],
      [
        108,
        113,
        ""
      ],
      [
        115,
        116,
        ""
      ],
      [
        374,
        384,
        ""
      ],
      [
        422,
        423,
        "    if: inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_readback_diagnostic'\n"
      ],
      [
        465,
        482,
        "      ${{ !cancelled() && needs.rehearse.result == 'success' &&\n      (!inputs.use_secondary_drive_vm || needs.sign_current429_vm.result == 'success') &&\n      (inputs.rehearsal_scope == 'backup_only' || (inputs.use_secondary_drive_vm && inputs.rehearsal_scope == 'inspection_release')) && inputs.private_current429_forward_capture && inputs.deploy_current429_if_verified }}\n"
      ],
      [
        494,
        497,
        ""
      ],
      [
        499,
        503,
        "          name: production-backup-migration-rehearsal-${{ github.run_id }}\n"
      ],
      [
        504,
        511,
        ""
      ],
      [
        519,
        520,
        ""
      ]
    ]
  ],
  [
    "0af3aa4ce85c9aea2ce1a0f8750d79b55dc751a5af207db0791d1c102a0f2de7",
    "9a513d5b4f187b3d6a37dd66408f22fec7e21c021d6699b852510e5a67af3b26",
    [
      [
        34,
        35,
        "        description: Verify four exact SQL changes and rollback on signed backup 47982306332\n"
      ],
      [
        40,
        41,
        "        description: Exact candidate commit for the four-SQL rehearsal\n"
      ],
      [
        46,
        47,
        "        description: Apply the four SQL changes only after a successful signed 429 rehearsal\n"
      ],
      [
        50,
        56,
        ""
      ],
      [
        86,
        88,
        "      ${{ (!inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_rollback' && inputs.rehearsal_scope != 'inspection_release' && inputs.rehearsal_scope != 'inspection_readback_diagnostic') ||\n"
      ],
      [
        95,
        96,
        "       !inputs.private_current428_forward_capture && !inputs.private_context_cost_diagnostic_only) }}\n"
      ],
      [
        108,
        113,
        ""
      ],
      [
        115,
        116,
        ""
      ],
      [
        473,
        483,
        ""
      ],
      [
        521,
        522,
        "    if: inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_readback_diagnostic'\n"
      ],
      [
        564,
        581,
        "      ${{ !cancelled() && needs.rehearse.result == 'success' &&\n      (!inputs.use_secondary_drive_vm || needs.sign_current429_vm.result == 'success') &&\n      (inputs.rehearsal_scope == 'backup_only' || (inputs.use_secondary_drive_vm && inputs.rehearsal_scope == 'inspection_release')) && inputs.private_current429_forward_capture && inputs.deploy_current429_if_verified }}\n"
      ],
      [
        593,
        596,
        ""
      ],
      [
        598,
        602,
        "          name: production-backup-migration-rehearsal-${{ github.run_id }}\n"
      ],
      [
        603,
        610,
        ""
      ],
      [
        618,
        619,
        ""
      ]
    ]
  ]
];
// Undo dispatch validation only in the exact historical projection.
// Neither the runtime nor current-job tests consume this inverse.
const dispatchVersions = [
  [
    "54906bc51e756a5e3079bf73171544da096a7002209561c51f28be045450f810",
    "ada7a660614c1050e6a584743086d703d83744cf444fcdb2251d4b9b6e326837",
    [
      [
        86,
        93,
        "      ${{ inputs.signed_rehearsal_run_id == '' && !(inputs.rehearsal_scope == 'inspection_release' && inputs.deploy_current429_if_verified) &&\n"
      ],
      [
        99,
        100,
        "       (inputs.rehearsal_scope == 'backup_only' || inputs.rehearsal_scope == 'inspection_release' || ((inputs.rehearsal_scope == 'inspection_rollback' || inputs.rehearsal_scope == 'inspection_readback_diagnostic') && !inputs.deploy_current429_if_verified)) &&\n"
      ],
      [
        101,
        102,
        "       !inputs.private_current428_forward_capture && !inputs.private_context_cost_diagnostic_only)) }}\n"
      ],
      [
        105,
        118,
        ""
      ],
      [
        201,
        215,
        ""
      ],
      [
        247,
        248,
        ""
      ],
      [
        409,
        410,
        "        if: always() && inputs.use_secondary_drive_vm\n"
      ],
      [
        431,
        432,
        "        if: always()\n"
      ]
    ]
  ],
  [
    "ff7fe72eb74ae25cf1c113cdeb740715523046e02a1aaa0d375ef77cbba168c9",
    "0af3aa4ce85c9aea2ce1a0f8750d79b55dc751a5af207db0791d1c102a0f2de7",
    [
      [
        86,
        93,
        "      ${{ inputs.signed_rehearsal_run_id == '' && !(inputs.rehearsal_scope == 'inspection_release' && inputs.deploy_current429_if_verified) &&\n"
      ],
      [
        99,
        100,
        "       (inputs.rehearsal_scope == 'backup_only' || inputs.rehearsal_scope == 'inspection_release' || ((inputs.rehearsal_scope == 'inspection_rollback' || inputs.rehearsal_scope == 'inspection_readback_diagnostic') && !inputs.deploy_current429_if_verified)) &&\n"
      ],
      [
        101,
        102,
        "       !inputs.private_current428_forward_capture && !inputs.private_context_cost_diagnostic_only)) }}\n"
      ],
      [
        105,
        118,
        ""
      ],
      [
        201,
        215,
        ""
      ],
      [
        346,
        347,
        ""
      ],
      [
        508,
        509,
        "        if: always() && inputs.use_secondary_drive_vm\n"
      ],
      [
        530,
        531,
        "        if: always()\n"
      ]
    ]
  ]
];
function beforeOwnerReview(source) {
  const dispatch = dispatchVersions.find(([hash]) => hash === digest(source));
  if (dispatch) {
    const lines = source.match(/[^\n]*\n|[^\n]+$/g);
    for (const [from, to, prior] of dispatch[2].toReversed()) lines.splice(from, to - from, prior);
    source = lines.join('');
    assert.equal(digest(source), dispatch[1], 'exact predecessor before dispatch validation');
  }
  const entry = reviewVersions.find(([key]) => key === digest(source));
  if (!entry) return source;
  const lines = source.match(/[^\n]*\n|[^\n]+$/g);
  for (const [from, to, prior] of entry[2].toReversed()) lines.splice(from, to - from, prior);
  const result = lines.join('');
  assert.equal(digest(result), entry[1], 'exact prior review workflow');
  return result;
}

// Project only the four reviewed, byte-exact inputs into their December 6 fixtures.
export function beforeContextCleanupBackup(source) {
  for (const name of ['run-official-local-storage-rehearsal.mjs','immutable-private-data-import.mjs','disaster-recovery-storage.mjs']) source=beforeTeton438(name,source);
  source = beforeOwnerReview(source);
  if (digest(source)==='dd3fa74d25c18d2c8ce7aa827c475a64089a54dfd0963c2243bcda338780117b') {
    const raw=readFileSync(new URL('../../release/installed-source/20261210_official_storage82_worker_inverse.json',import.meta.url),'utf8');
    assert.equal(digest(raw),'f807b35b9d7863adc66134b04a51ff7d56d0cdd797c6b064ac3a670575ab64ff');
    const inverse=JSON.parse(raw);
    assert.equal(inverse.format,'custodial.official-storage82-worker-inverse.v1');
    assert.equal(inverse.path,'scripts/run-official-local-storage-rehearsal.mjs');
    assert.equal(digest(source),inverse.current_sha256);
    for (const h of inverse.reverse_hunks.toReversed()) {
      assert.equal(source.slice(h.start,h.end),h.current);
      source=source.slice(0,h.start)+h.previous+source.slice(h.end);
    }
    assert.equal(digest(source),inverse.previous_sha256);
    assert.equal(digest(source),'e6e841dc3e225e38ab060d680fd9aacbb9d2e29f30f9e06f906a4d509c8aaf79');
  }
  // Undo only the complete reviewed authority diagnostic before the existing
  // backup projection. Altered vocabulary, context or bytes never project.
  if (digest(source) === 'e6e841dc3e225e38ab060d680fd9aacbb9d2e29f30f9e06f906a4d509c8aaf79') {
    const start = source.indexOf("  // Preserve only the importer's preclassified label");
    const end = source.indexOf("  if (phase === 'read_committed_fresh_original_data'", start);
    assert.ok(start >= 0 && end > start);
    source = (source.slice(0, start) + source.slice(end))
      .replace("'source_phase','authority_refusal','fresh_stage'", "'source_phase','fresh_stage'");
    assert.equal(digest(source), '3d9fea70a4570eaf676155805d16eb7e33439727962778f40b6e5f0260ee05d1', 'exact pre-diagnostic Storage runner');
  }
  const verified = new Map([
    ['c7dcbc826aaff196b5b2c9f5bd0e71789cd0440146f6896b63d7ead994fb6d9d','8a5b5c2a7181a68e9f68c3f3c41e8166f71645f5be9c6da1762cb51789bb7c84'],
    ['e43097df944196dcf2704b3a27dd73cc8261b69c86b362a2bb6fd1f7b3f9a711','e549dcc1117a65a9eb99369fd7ffb726aac9ae5f3449920214a5b0db53d97595'],
    ['9a513d5b4f187b3d6a37dd66408f22fec7e21c021d6699b852510e5a67af3b26','0fdc8690ae4ee822230aae5aa5389d3adcdae2ac50986787eb447f2c042097f6'],
    ['3d9fea70a4570eaf676155805d16eb7e33439727962778f40b6e5f0260ee05d1','056d5577f49af25e04061a2b3e577398200ab36763ac9e542058ce8bde4bb2b3'],
  ]);
  const expected = verified.get(digest(source));
  if (!expected) return source;
  const prior = source
    .replaceAll('47982306332','47698206266')
    .replaceAll('16132563680','16007906748')
    .replaceAll('38588288','104279120')
    .replaceAll('fec2f0a353584fd4d1a2125620aa2d743f968e10e7e23b18421aa2ee73a0032d','e1208b6a97d929d51fd3691afa3815c668adbde436bb4eab94a118329278bc6d')
    .replaceAll('b9af0fe84aea83d1e9143198ee4f0ed00f8c58a338121297ca013fd74ea9191f','fa2f8f53d8535e13c9be82d101a433cc44aaa4e9dcc0c3b49c0ed108fdc7a4ce');
  assert.equal(digest(prior), expected, 'exact December 6 predecessor');
  return prior;
}

// Historical fixtures only. A changed input never projects to an accepted predecessor.
export function beforeDecember7Schedule(source) {
  source = beforeContextCleanupBackup(source);
  const verified = new Map([
    ['8a5b5c2a7181a68e9f68c3f3c41e8166f71645f5be9c6da1762cb51789bb7c84','34d54a089eaf87a07c271046a61ff92365c48e336ded53862477c1f6b627958a'],
    ['e549dcc1117a65a9eb99369fd7ffb726aac9ae5f3449920214a5b0db53d97595','5d17ae4e3935f9bdd509a269c9d4870ee4fa5d3663f922deb41213830c3418cd'],
    ['0fdc8690ae4ee822230aae5aa5389d3adcdae2ac50986787eb447f2c042097f6','b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd'],
    ['24648b76a5ccbf0f4bf3defe766f858f100d03105fc46001f5fc0183e617d511','a144bf638c794ecd53f318b20513bd52f3b0687b2f40d74b1397427f68353248'],
  ]);
  const expected = verified.get(digest(source));
  if (!expected) return source;
  const prior = source
    .replaceAll('47698206266','46469424669')
    .replaceAll('16007906748','15403111935')
    .replaceAll('104279120','100020256')
    .replaceAll('e1208b6a97d929d51fd3691afa3815c668adbde436bb4eab94a118329278bc6d','2d6e5b05de6b5631ca8baf6e78b2621145aa169db9d01fdd007e6f73a860fb78')
    .replaceAll('fa2f8f53d8535e13c9be82d101a433cc44aaa4e9dcc0c3b49c0ed108fdc7a4ce','14d1aed54b83374d44f9c1a7de758625e0dcb6637be1d3142af04fccbdef7e62');
  assert.equal(digest(prior), expected, 'exact November 30 predecessor');
  return prior;
}

// Each historical workflow expands to its own verified shell.
const currentWeekShellWorkflows = new Set([
  'b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd',
  '3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f',
  'bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3',
]);
const reviewed = new Map([
  [dispatchVersions[0][0],dispatchVersions[1][0]],
  [reviewVersions[0][0],reviewVersions[1][0]],
  ['c7dcbc826aaff196b5b2c9f5bd0e71789cd0440146f6896b63d7ead994fb6d9d','9a513d5b4f187b3d6a37dd66408f22fec7e21c021d6699b852510e5a67af3b26'],
  ['8a5b5c2a7181a68e9f68c3f3c41e8166f71645f5be9c6da1762cb51789bb7c84','0fdc8690ae4ee822230aae5aa5389d3adcdae2ac50986787eb447f2c042097f6'],
  ['34d54a089eaf87a07c271046a61ff92365c48e336ded53862477c1f6b627958a','b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd'],
  ['ac69a564eb784e7906483dac904d7a88df2e197753bb1bf469284b681cdd3fb2','bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3'],
  ['2a2640306d29468f47a72ae4ad278ef0e6f927be2aabfb3f0196e9ef1222776c','3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f'],
  ['b85c0df99b6b402585d4ed7228030a53d12ddac4314a876104fa51662d4cdad3','2c766a3d081399c9fd53004838f083c9ed987663fc7e050f44d332dc19639d47'],
  ['e41ba1a6af06494031a46b0b79e83595441405114b5a2e0dbe3dea65a80bdfee','faa73cf68bd2b2f72487b9bf83fae203841facdf534e85e8a7ffbdfa6e2e794c'],
]);

// Only these two exact inputs may be projected to their November 25 fixture.
export function beforePublishedWeekBackup(source) {
  const previousDigests = {
    '5d17ae4e3935f9bdd509a269c9d4870ee4fa5d3663f922deb41213830c3418cd': '5f92ccd7bea6d6f6262f40b36cfd2658ba4a050b28b07f29324e45af44b67d66',
    '3517a8029c3ee070ef81054ffb1a14fc1a7cfecf56edb0027088bb86edad3b7f': 'faa73cf68bd2b2f72487b9bf83fae203841facdf534e85e8a7ffbdfa6e2e794c',
  };
  const expected = previousDigests[digest(source)];
  if (!expected) return source;
  const prior = source.replaceAll('46469424669', '45645963579')
    .replaceAll('100020256', '96961760')
    .replaceAll('2d6e5b05de6b5631ca8baf6e78b2621145aa169db9d01fdd007e6f73a860fb78', '86e4a42617a7da2c9b6b28ef24a8d3cef9e0e64580fba77aa94666effb8cf3db')
    .replace(/^ +test "\$backup_artifact_id" = '15403111935'\n/m, '');
  assert.equal(digest(prior), expected);
  return prior;
}

// Historical contracts consume both the checked-in workflow and its static shell expansion.
export function compactInspectionWorkflow(source) {
  const expandedDigest = digest(source);
  if (!['bbb4e0eedfc622c50ebe7251313a89f47e1052776d00b9ab7d1e2f47201674f3',
    'b169aa4268b72fddfb6fa51b6f6fccc4817e9dd2276a6e4785f4f6dab4de38bd'].includes(expandedDigest)) return source;
  const original = [...reviewed].find(([, expanded]) => expanded === expandedDigest);
  const shell = readFileSync(new URL('../prepare-backup-rehearsal-context.sh', import.meta.url), 'utf8');
  const indented = beforeDecember7Schedule(shell).replace(/^(.+)$/gm, '          $1');
  assert.equal(source.split(indented).length, 2);
  const compact = source.replace(indented, () => include);
  assert.equal(digest(compact), original[0]);
  return compact;
}

export function withRehearsalContext(workflow) {
  if (!workflow.includes(include)) return workflow;
  const expected = reviewed.get(digest(workflow));
  if (!expected) return workflow;
  let shell = readFileSync(new URL('../prepare-backup-rehearsal-context.sh', import.meta.url), 'utf8');
  assert.equal(digest(shell), 'e43097df944196dcf2704b3a27dd73cc8261b69c86b362a2bb6fd1f7b3f9a711', 'registered backup verification and cleanup shell');
  if (expected !== dispatchVersions[1][0] && expected !== reviewVersions[1][0] && expected !== '9a513d5b4f187b3d6a37dd66408f22fec7e21c021d6699b852510e5a67af3b26') shell = beforeContextCleanupBackup(shell);
  if (expected !== dispatchVersions[1][0] && expected !== reviewVersions[1][0] && expected !== '9a513d5b4f187b3d6a37dd66408f22fec7e21c021d6699b852510e5a67af3b26' && expected !== '0fdc8690ae4ee822230aae5aa5389d3adcdae2ac50986787eb447f2c042097f6') {
    shell = beforeDecember7Schedule(shell);
    if (!currentWeekShellWorkflows.has(expected)) shell = beforePublishedWeekBackup(shell);
  }
  assert.equal(workflow.split(include).length, 2);
  const expanded = workflow.replace(include, () => shell.replace(/^(.+)$/gm, '          $1'));
  assert.equal(digest(expanded), expected, 'complete current shell and surrounding workflow');
  return expanded;
}

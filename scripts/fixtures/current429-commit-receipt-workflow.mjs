import {beforeOrdinaryCatalogDiagnostic} from './before-ordinary-catalog-diagnostic.mjs';
import {beforePublishedWeekBackup,compactInspectionWorkflow,withRehearsalContext} from './rehearsal-shell-source.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const sha = text => createHash('sha256').update(text).digest('hex');

// Reverse only the verified addition of the original transaction receipts.
export function beforeCurrent429CommitReceipts(source) {
  source = beforeOrdinaryCatalogDiagnostic('.github/workflows/production-backup-migration-rehearsal.yml',source);
  source = compactInspectionWorkflow(source);
  // Historical source proofs compare the predecessor, current dispatch tests use the live file.
  if (sha(source) === 'ac69a564eb784e7906483dac904d7a88df2e197753bb1bf469284b681cdd3fb2') {
    const lines = source.match(/[^\n]*\n|[^\n]+$/g);
    for (const [offset,count,original] of [
      [462,1,[]],
      [459,1,["      - name: Verify signed rehearsal and apply the exact four SQL changes\n"]],
      [442,1,["      inputs.rehearsal_scope == 'backup_only' && inputs.private_current429_forward_capture && inputs.deploy_current429_if_verified }}\n"]],
      [416,1,[]],
      [132,2,["          REHEARSAL_SCOPE: ${{ inputs.rehearsal_scope == 'inspection_rollback' && 'backup_only' || inputs.rehearsal_scope || 'full_candidate' }}\n"]],
      [85,1,["       (inputs.rehearsal_scope == 'backup_only' || (inputs.rehearsal_scope == 'inspection_rollback' && !inputs.deploy_current429_if_verified)) &&\n"]],
      [79,1,["      ${{ (!inputs.use_secondary_drive_vm && inputs.rehearsal_scope != 'inspection_rollback') ||\n"]],
      [18,1,[]],
    ]) lines.splice(offset,count,...original);
    source=lines.join('');
    assert.equal(sha(source),'2a2640306d29468f47a72ae4ad278ef0e6f927be2aabfb3f0196e9ef1222776c');
  }
  source = beforePublishedWeekBackup(withRehearsalContext(source));
  // Compare historical contracts against the exact four-SQL workflow. Current
  // dispatch and signature tests always exercise the actual successor.
  if (sha(source) === 'faa73cf68bd2b2f72487b9bf83fae203841facdf534e85e8a7ffbdfa6e2e794c') {
    const lines = source.match(/[^\n]*\n|[^\n]+$/g);
    const changes = [
      [537,1,["      inputs.private_current429_forward_capture && inputs.deploy_current429_if_verified }}\n"]],
      [512,1,[]],
      [131,2,["          REHEARSAL_SCOPE: ${{ inputs.rehearsal_scope || 'full_candidate' }}\n"]],
      [83,2,["       inputs.current429_candidate_commit == github.sha && inputs.rehearsal_scope == 'backup_only' &&\n"]],
      [78,2,["      ${{ !inputs.use_secondary_drive_vm ||\n","      (github.repository == 'lasrevinu333-design/memphis-zoo-mcp' &&\n"]],
      [17,1,[]],
    ];
    for (const [offset, count, previous] of changes) lines.splice(offset, count, ...previous);
    source = lines.join('');
    assert.equal(sha(source), '2c766a3d081399c9fd53004838f083c9ed987663fc7e050f44d332dc19639d47');
  }
  // Historical checks use the exact predecessor of the CLI pagination repair.
  if (sha(source) === '2c766a3d081399c9fd53004838f083c9ed987663fc7e050f44d332dc19639d47') {
    source = source.replace('gh api --paginate "', 'gh api --paginate --slurp "')
      .replace('jq -ser --arg name "$art_name"', 'jq -er --arg name "$art_name"');
    assert.equal(sha(source), '84ac722914db32f2631fb8dbe1f441a23ac0e9a48a8a6d284249710a13c20485');
  }
  if (sha(source) !== '84ac722914db32f2631fb8dbe1f441a23ac0e9a48a8a6d284249710a13c20485') return source;
  const previous = source.replace("          path: |\n            ${{ runner.temp }}/current429-apply-receipt.jsonl\n            ${{ runner.temp }}/current429-production-migration-commit-*.json",
    "          path: ${{ runner.temp }}/current429-apply-receipt.jsonl");
  assert.equal(sha(previous), '955f0a738adce02b5c342eb50e0c7a6cc808091c7f3a074a854c7aae57c2ceb0');
  return previous;
}

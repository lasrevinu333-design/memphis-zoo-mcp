import assert from 'node:assert/strict';
import {createHash,createPublicKey,verify} from 'node:crypto';
import { RELEASE_ATTESTATION_TRUST_ROOTS } from '../src/release-contract.js';
import { stableJson } from './disaster-recovery-crypto.mjs';

export function assertRenderActivation({envelope,configuration,appAttestation,schedulerAttestation,publicKeyPem,
  now=Date.now(),trustRoots=RELEASE_ATTESTATION_TRUST_ROOTS}) {
  const proof=envelope?.proof;
  assert.equal(proof?.schema,'custodial.render-activation-readback.v1');
  assert.equal(proof.workspace_id,'tea-d7fskul8nd3s73ffje80');
  assert.equal(proof.frontend_commit_sha,appAttestation.frontend_commit_sha);
  assert.equal(proof.frontend_commit_sha,schedulerAttestation.frontend_commit_sha);
  assert.equal(proof.release_id,appAttestation.release_id);
  assert.equal(proof.release_id,schedulerAttestation.release_id);
  const at=Date.parse(proof.observed_at);
  assert.ok(Number.isFinite(at)&&at<=now&&now-at<10*60_000,'Fresh authenticated Render platform readback required');
  assert.deepEqual(Object.keys(proof.services).sort(),['backend','static_weekly_control_plane']);
  assert.equal(envelope.algorithm,'ed25519');
  assert.equal(envelope.key_id,appAttestation.signature.key_id);
  assert.equal(envelope.key_id,schedulerAttestation.signature.key_id);
  const root=trustRoots.find(item=>item.keyId===envelope.key_id);
  assert.ok(root,'Approved release trust root required');
  const key=createPublicKey(publicKeyPem);
  assert.equal(key.asymmetricKeyType,'ed25519');
  assert.equal(createHash('sha256').update(key.export({type:'spki',format:'der'})).digest('hex'),root.publicKeySpkiSha256);
  assert.match(envelope.signature,/^[A-Za-z0-9+/]+={0,2}$/);
  const signature=Buffer.from(envelope.signature,'base64');
  assert.equal(signature.length,64);
  assert.ok(verify(null,Buffer.from(stableJson(proof)+'\n'),key,signature),'Render activation readback signature invalid');
  for(const [name,attestation,serviceId] of [
    ['backend',appAttestation,'srv-d7fsvg57vvec73bhe2r0'],
    ['static_weekly_control_plane',schedulerAttestation,'srv-da56jjou01pc73e67dn0']
  ]){
    const live=proof.services[name],expected=configuration.services[name];
    assert.equal(live.status,'live');
    assert.equal(live.auto_deploy_off,true);
    assert.equal(live.service_id,serviceId);
    assert.match(live.deployment_id,/^dep-[a-z0-9]+$/);
    assert.equal(live.deployment_commit,attestation.backend_commit_sha);
    for(const field of ['service_id','deployment_id','deployment_commit','public_url'])
      assert.equal(live[field],expected[field],name+' live Render '+field+' differs');
  }
  return proof.services;
}

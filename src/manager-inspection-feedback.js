const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const INSPECTION_FEEDBACK_JOB = "manager_inspection_feedback_v1";

export function createInspectionFeedbackHandler({ runRpc, backendSecret }) {
  return async function deliverInspectionFeedback(job, mutationLease) {
    const { job_id: jobId, lease_token: lease, source_id: id } = job || {};
    if (![jobId, lease, id].every(value => typeof value === "string" && uuid.test(value))
        || job.job_type !== INSPECTION_FEEDBACK_JOB || job.job_key !== `manager-inspection-feedback:${id}`
        || job.payload_json?.inspection_id !== id || Object.keys(job.payload_json).length !== 1) {
      throw new Error("Invalid inspection feedback job.");
    }
    mutationLease.assertActive();
    let receipt;
    try {
      receipt = await runRpc("custodial_inspection_feedback_job_v1", {
        p_job_id: jobId, p_lease_token: lease, p_backend_execution_secret: backendSecret(),
      });
    } catch {
      // The operational worker persists error text. Keep private coaching and credentials out of it.
      throw new Error("Inspection feedback delivery could not be confirmed.");
    }
    mutationLease.assertActive();
    if (receipt?.inspection_id === id && uuid.test(receipt.employee_id)
        && receipt.disposition === "withheld_after_correction" && !receipt.message_id && !receipt.client_message_id) {
      return { inspection_id: id, disposition: receipt.disposition };
    }
    if (receipt?.inspection_id !== id || !uuid.test(receipt?.employee_id)
        || !uuid.test(receipt?.message_id) || receipt?.client_message_id !== `manager-inspection:${id}:${receipt.employee_id}`) {
      throw new Error("Invalid inspection feedback receipt.");
    }
    return { inspection_id: id, message_id: receipt.message_id };
  };
}

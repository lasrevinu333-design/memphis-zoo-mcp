export async function readOriginalMigrationCommitStatus(query, transactionId) {
  if (typeof transactionId !== "string" || !/^[1-9][0-9]{0,19}$/.test(transactionId)
      || BigInt(transactionId) > 18446744073709551615n) {
    throw new Error("An exact original PostgreSQL transaction ID is required.");
  }
  const result = await query("select pg_catalog.pg_xact_status($1::pg_catalog.xid8) as status", [transactionId]);
  const status = result.rowCount === 1 ? result.rows[0]?.status : null;
  if (status === "committed") return "COMMITTED";
  if (status === "aborted") return "ROLLED_BACK";
  return "UNRESOLVED";
}

// Isolated Linux restore sessions only. A killed client must not leave a long
// server query holding the restore locks until that query happens to finish.
// This setting changes no data, grants, transaction or retry disposition.
export const RESTORE_DISCONNECT_CHECK_SQL =
  "select pg_catalog.set_config('client_connection_check_interval','1000',false) as interval";

export async function configureRestoreDisconnectCheck(client) {
  const result = await client.query(RESTORE_DISCONNECT_CHECK_SQL);
  if (result?.rows?.length !== 1 || result.rows[0].interval !== '1s') {
    throw new Error('Isolated restore client disconnect detection is unavailable.');
  }
}

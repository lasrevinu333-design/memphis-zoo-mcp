import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import { setTimeout } from "node:timers/promises";
import { ownedDockerTestContainer } from "./owned-docker-test-container.mjs";

const image = "supabase/postgres@sha256:fbf77524fc188126c1775fd2d2e54040bde295438a3e6f07936f3c39e6f688ed";
const execute = promisify(execFile);

export async function startOwnedRecoveryTestPostgres() {
  if (Object.hasOwn(process.env, "RESTORE_DRILL_DATABASE_URL")) {
    throw new Error("Remove RESTORE_DRILL_DATABASE_URL. Recovery fixtures now construct their own disposable PostgreSQL.");
  }
  const docker = (args) => execute("docker", args, { timeout: 30_000 });
  const fixture = ownedDockerTestContainer(docker, "mz_recovery_test");
  const password = randomBytes(24).toString("hex");
  try {
    const id = await fixture.start(["--pull=never", "--publish", "127.0.0.1::5432",
      "--tmpfs", "/var/lib/postgresql/data:rw,size=1g", "-e", `POSTGRES_PASSWORD=${password}`,
      image, "-c", "listen_addresses=*", "-c", "cron.launch_active_jobs=off"]);
    const { stdout } = await docker(["port", id, "5432/tcp"]);
    const port = /^127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(stdout.trim())?.[1];
    if (!port) throw new Error("Unexpected PostgreSQL fixture port.");
    const deadline = Date.now() + 60_000;
    while (true) {
      try {
        // TCP readiness inside this exact container excludes temporary Unix-socket initialization.
        await docker(["exec", id, "pg_isready", "-h", "127.0.0.1", "-d", "postgres"]);
        break;
      } catch (error) {
        if (Date.now() >= deadline) throw error;
        await setTimeout(300);
      }
    }
    return {
      adminUrl: `postgresql://supabase_admin:${password}@127.0.0.1:${port}/postgres`,
      cleanup: fixture.cleanup,
    };
  } catch (error) {
    try { await fixture.cleanup(); }
    catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "Owned PostgreSQL fixture startup and cleanup failed.", { cause: error });
    }
    throw error;
  }
}

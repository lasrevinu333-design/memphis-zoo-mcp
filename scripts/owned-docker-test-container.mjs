import { randomUUID } from "node:crypto";

// Keep the ID returned by create before asking Docker to start the fixture.
// A failed create has no removal authority, even if the fixture name is taken.
export function ownedDockerTestContainer(docker, prefix) {
  const name = prefix + "_" + randomUUID().replaceAll("-", "");
  let id;
  return {
    name,
    get id() { return id; },
    async start(options) {
      const created = await docker(["create", "--name", name, ...options]);
      const candidate = (typeof created === "string" ? created : created.stdout).trim();
      if (!/^[a-f0-9]{64}$/.test(candidate)) throw new Error("Docker did not return the fixture container ID");
      id = candidate;
      await docker(["start", id]);
      return id;
    },
    async cleanup() {
      if (!id) return;
      await docker(["rm", "--force", "--volumes", id]);
      const listing = await docker(["ps", "--all", "--no-trunc", "--filter", `id=${id}`, "--format", "{{.ID}}"]);
      if ((typeof listing === "string" ? listing : listing.stdout).trim()) {
        throw new Error(`Owned Docker test fixture still exists (${id})`);
      }
      id = undefined;
    },
  };
}

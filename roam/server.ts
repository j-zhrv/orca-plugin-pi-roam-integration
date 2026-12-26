import {
  checkValue, contribute, defineFacet, invalid, obj, opt, str, TypedPath,
  type Static, type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { type MachineId, ThisDevice } from "@earendil-works/pi-roam/v1/environments";
import { makeWorkspace, OneThing, ServerCommands, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { orcaPlugin } from "./plugin.ts";

const Open = obj({
  folder: TypedPath,
  resume: opt(str<WorkspaceId>({ min: 1, max: 200, pattern: "^[a-zA-Z0-9_-]+$" })),
});

// ServerCommands are local to the owner's Pi socket. No HTTP handler or web code.
export default defineFacet((host) => {
  contribute(host, orcaPlugin.id("open"), (self) => {
    const things = self.get(Things, {});
    const device = self.get(OneThing, { kind: ThisDevice.name });
    self.contribute(ServerCommands, {
      name: "orca-open",
      run: async (context, args) => {
        const problem = checkValue(Open, args);
        if (problem !== undefined) throw invalid("args", problem);
        const { folder, resume } = args as Static<typeof Open>;
        if (resume) {
          const [previous] = await things.archivedOf({ workspaces: [resume] }, context);
          if (previous?.archived === false) return { session: resume, created: false };
        }
        const machine = device.thing.value;
        if (machine === "") throw new Error("This device is unavailable");
        const person = await things.owner({}, context);
        const { workspace } = await makeWorkspace(things, SessionWorkspace, {
          workspace: await things.pi({}, context),
          name: "Orca · " + (folder.replaceAll("\\", "/").split("/").pop() || "/").slice(0, 120),
          input: {
            shared: false,
            nameFromFirstMessage: true,
            location: { kind: "folder", location: { machine: machine as MachineId, folder } },
          },
          by: { kind: "person", person },
        }, context);
        return { session: workspace, created: true };
      },
    });
  });
});

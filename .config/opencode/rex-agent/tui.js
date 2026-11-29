import { Plugin } from "@opencode/plugin/tui";
import { setupResume } from "./resume.js";

const tokenKey = Symbol.for("dotfiles.opencode.osc7577-token");
export default Plugin.define({
  id: "dotfiles.rex-resume",
  setup(api) {
    if (!process.env.REX_BLOCK) return;
    if (api.options.commands !== false) api.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "dotfiles.rex.status",
        title: "Rex Integration",
        group: "Rex",
        palette: true,
        slash: { name: "rex", arguments: true },
        run(input) {
          if (String(input ?? "").trim() === "test") {
            const title = Buffer.from("OpenCode notification test").toString("base64");
            process.stdout.write(`\x1b]7501;id=opencode-notification-test:state=done:app=opencode:title=${title}\x1b\\`);
            api.ui.toast.show({ message: "Native Rex notification test sent; background Rex to test macOS delivery", variant: "info" });
          } else {
            api.ui.toast.show({ message: "Notifications are managed by Rex for both agents: Settings > Notifications > Program Activity", variant: "info" });
          }
        },
      }],
    }));
    const token = process.env.OSC7577_TOKEN;
    delete process.env.OSC7577_TOKEN;
    if (token) globalThis[tokenKey] = token;
    return setupResume(api, {
      token: globalThis[tokenKey], pid: process.pid, now: Date.now,
      write: (s) => process.stdout.write(s),
      interval: setInterval, cancel: clearInterval,
    });
  },
});

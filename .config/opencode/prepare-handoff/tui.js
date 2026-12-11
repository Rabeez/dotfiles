import { Plugin } from "@opencode/plugin/tui";
import { setupHandoff } from "./handoff.js";

export default Plugin.define({ id: "dotfiles.prepare-handoff", setup: setupHandoff });

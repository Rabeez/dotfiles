import { createHash } from "node:crypto";

const base64 = (text) => Buffer.from(text).toString("base64");

export function resumeSequence(body, token) {
  const mac = createHash("sha256").update(`${body}:${token}`).digest("hex");
  return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
}

export function resumeReport(token, pid, now, target) {
  const base = `pid=${pid}:time=${Math.floor(now / 1000)}`;
  const payload = target
    ? `argv=${target.argv.map(base64).join(",")}:cwd=${base64(target.cwd)}`
    : "clear=1";
  return resumeSequence(`${base}:${payload}`, token);
}

export function notificationTestSequence(app, title) {
  if (app !== "pi" && app !== "opencode") throw new TypeError("Unknown Rex agent");
  return `\x1b]7501;id=${app}-notification-test:state=done:app=${app}:title=${base64(title)}\x1b\\`;
}

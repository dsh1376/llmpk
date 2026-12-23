import { spawn } from "node:child_process";

/** The command that opens an address in the system browser. */
const COMMAND = process.platform === "darwin" ? "open" : "xdg-open";

/**
 * Open an https address in the system browser, without a shell. Rejects when the command is
 * missing or fails. `xdg-open` can stay in the foreground, so after `grace` it counts as opened.
 */
export function openUrl(url: string, command = COMMAND, grace = 3000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (new URL(url).protocol !== "https:") throw new Error("only https addresses open");
    const child = spawn(command, [url], { detached: true, stdio: "ignore" });
    // Neither the timer nor the child may keep the process alive after the app quits.
    const timer = setTimeout(resolve, grace);
    timer.unref();
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`${command} failed: ${signal ?? code}`));
    });
    child.unref();
  });
}

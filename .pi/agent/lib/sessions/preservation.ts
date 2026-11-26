import { readFile, writeFile } from "node:fs/promises";

export async function preserveOriginalSession(
  ctx: any,
  operation: () => Promise<void>,
): Promise<void> {
  const originalPath = ctx.sessionManager?.getSessionFile?.();
  if (!originalPath) {
    await operation();
    return;
  }
  let original: Buffer;
  try {
    original = await readFile(originalPath);
  } catch (error: any) {
    if (error?.code === "ENOENT") {
      await operation();
      return;
    }
    throw error;
  }
  let operationError: unknown;
  try {
    await operation();
  } catch (error) {
    operationError = error;
  }
  let current: Buffer | undefined;
  try {
    current = await readFile(originalPath);
  } catch {}
  const preserved = current !== undefined
    && current.length >= original.length
    && current.subarray(0, original.length).equals(original);
  if (!preserved) {
    await writeFile(originalPath, original);
    const error = new Error(`Split session attempted to overwrite the original session: ${originalPath}`);
    ctx.ui.notify(error.message, "error");
    throw error;
  }
  if (operationError) throw operationError;
}

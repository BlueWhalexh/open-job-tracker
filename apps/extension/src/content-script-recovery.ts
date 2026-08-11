const MISSING_RECEIVER_PATTERN = /receiving end does not exist|could not establish connection/i;

export function isMissingContentScriptError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return MISSING_RECEIVER_PATTERN.test(message);
}

export async function withContentScriptRecovery<T>(
  send: () => Promise<T>,
  inject: () => Promise<void>
): Promise<T> {
  try {
    return await send();
  } catch (error) {
    if (!isMissingContentScriptError(error)) throw error;
    await inject();
    return send();
  }
}

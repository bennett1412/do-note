type PendingEntry = {
  promise: Promise<string | null>;
  resolve: (realId: string | null) => void;
};

const TEMP_ID_PREFIX = "temp-";
const pendingTempIds = new Map<string, PendingEntry>();
const settledTempIds = new Map<string, string>();

export const createTempNoteId = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${TEMP_ID_PREFIX}${crypto.randomUUID()}`;
  }
  return `${TEMP_ID_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`;
};

export const isTempNoteId = (id: string): boolean => id.startsWith(TEMP_ID_PREFIX);

export const registerTempNoteId = (tempId: string): void => {
  if (pendingTempIds.has(tempId)) return;
  let resolveFn!: (realId: string | null) => void;
  const promise = new Promise<string | null>((resolve) => {
    resolveFn = resolve;
  });
  pendingTempIds.set(tempId, { promise, resolve: resolveFn });
};

export const settleTempNoteId = (tempId: string, realId: string | null): void => {
  if (realId) {
    settledTempIds.set(tempId, realId);
  }
  const entry = pendingTempIds.get(tempId);
  if (!entry) return;
  pendingTempIds.delete(tempId);
  entry.resolve(realId);
};

export const getSettledTempId = (tempId: string): string | undefined =>
  settledTempIds.get(tempId);

/**
 * Resolves a note ID before firing a server request.
 * If the note was optimistically created and is still awaiting its server ID,
 * waits until creation settles and returns the real ID (or null if creation failed).
 */
export const resolveNoteId = async (id: string): Promise<string | null> => {
  if (!isTempNoteId(id)) return id;
  const settled = settledTempIds.get(id);
  if (settled) return settled;
  const entry = pendingTempIds.get(id);
  if (!entry) return null;
  return entry.promise;
};

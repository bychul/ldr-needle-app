// Injectable clock / id source so tests are deterministic.
let counter = 0;
export const ctx = {
  now: (): string => new Date().toISOString(),
  uuid: (): string =>
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `id-${Date.now().toString(36)}-${(counter++).toString(36)}`,
};

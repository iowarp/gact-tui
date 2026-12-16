/** Tab storage is optional in private browsing. The route and in-memory draft still work. */
export function withCodeTabStorage<T>(access: (storage: Storage) => T) {
  try {
    return access(sessionStorage);
  } catch {
    return undefined;
  }
}

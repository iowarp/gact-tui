/** The workspace and name of `artifact://<workspace>/<name>@latest`, or `undefined`. */
export function latestArtifactSource(
  uri: unknown,
): { workspaceId: string; name: string } | undefined {
  if (typeof uri !== 'string') return undefined;
  const match = /^artifact:\/\/([A-Za-z0-9_-]+)\/([^@\s?#]+)@latest$/u.exec(uri);
  if (!match) return undefined;
  let name = match[2]!;
  try {
    name = decodeURIComponent(name);
  } catch {
    // A name that is not percent-encoded is matched as written.
  }
  return { workspaceId: match[1]!, name };
}

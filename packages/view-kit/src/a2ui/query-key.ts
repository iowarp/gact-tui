/**
 * The key of a read, for the cache. The first part names what is read, the second its source,
 * so an app can read one kind of thing again without knowing the rest.
 */
export const queryKey = <
  const Parts extends readonly (string | number | boolean | null | undefined)[],
>(
  name: string,
  ...parts: Parts
) => [name, ...parts] as const;

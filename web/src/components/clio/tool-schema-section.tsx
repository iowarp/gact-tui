import { t } from '@lingui/core/macro';

/** Readable schema fields shared by the tool catalog and MCP inventories. */
export function SchemaSection({
  empty,
  schema,
  title,
}: {
  empty: string;
  schema: Record<string, unknown>;
  title: string;
}) {
  const properties = schemaProperties(schema);
  const required = new Set(Array.isArray(schema.required) ? schema.required.map(String) : []);
  const type = schemaType(schema);
  return (
    <section className="grid gap-2">
      {title ? (
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold">{title}</h3>
          {schemaType(schema) ? (
            <code className="text-xs text-muted-foreground">{schemaType(schema)}</code>
          ) : null}
        </div>
      ) : null}
      {properties.length ? (
        <dl className="divide-y divide-border/50">
          {properties.map(([name, value]) => {
            const propType = schemaType(value);
            const description = schemaDescriptionText(value);
            const details = schemaDetails(value);
            return (
              <div
                className="grid items-start gap-2 py-3 sm:grid-cols-[minmax(10rem,0.4fr)_minmax(0,1fr)]"
                key={name}
              >
                <dt className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
                  <code className="break-all text-sm font-medium text-foreground">{name}</code>
                  {required.has(name) ? (
                    <span className="text-xs text-muted-foreground">{t`required`}</span>
                  ) : (
                    <span className="text-xs text-muted-foreground">{t`optional`}</span>
                  )}
                </dt>
                <dd className="grid min-w-0 gap-1 text-sm leading-6">
                  {description ? (
                    <>
                      <p>
                        {propType ? (
                          <code className="mr-2 text-xs text-muted-foreground">{propType}</code>
                        ) : null}
                        {description}
                      </p>
                      {details.length ? (
                        <p className="text-xs text-muted-foreground">{details.join(' ')}</p>
                      ) : null}
                    </>
                  ) : (
                    <p>
                      {propType ? (
                        <code className="mr-2 text-xs text-muted-foreground">{propType}</code>
                      ) : null}
                      {details.length ? (
                        <span className="text-xs text-muted-foreground">{details.join(' ')}</span>
                      ) : null}
                    </p>
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
      ) : Object.keys(schema).length ? (
        <div className="grid gap-1 text-sm leading-6 text-muted-foreground">
          <p>
            {schemaDescriptionText(schema) ||
              (type ? t`Declared as ${type}.` : t`Declared as a structured value.`)}
          </p>
          {schemaDetails(schema).length ? (
            <p className="text-xs">{schemaDetails(schema).join(' ')}</p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">{empty}</p>
      )}
    </section>
  );
}

function schemaProperties(
  schema: Record<string, unknown>,
): Array<[string, Record<string, unknown>]> {
  const value = schema.properties;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [];
  return Object.entries(value).map(([name, property]) => [
    name,
    property && typeof property === 'object' && !Array.isArray(property)
      ? (property as Record<string, unknown>)
      : {},
  ]);
}

function schemaType(schema: Record<string, unknown>): string {
  if (Array.isArray(schema.type)) return schema.type.join(' | ');
  if (typeof schema.type === 'string') {
    if (schema.type === 'array' && schema.items && typeof schema.items === 'object') {
      return `${schemaType(schema.items as Record<string, unknown>) || 'value'}[]`;
    }
    return schema.type;
  }
  if (Array.isArray(schema.enum)) return schema.enum.map(String).join(' | ');
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf
      .filter(
        (value): value is Record<string, unknown> => Boolean(value) && typeof value === 'object',
      )
      .map(schemaType)
      .filter(Boolean)
      .join(' | ');
  }
  return '';
}

function schemaDescriptionText(schema: Record<string, unknown>): string {
  return typeof schema.description === 'string' ? schema.description.trim() : '';
}

function formatSchemaDefault(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value.trim().length > 0 ? value : null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value) ?? null;
  } catch {
    return null;
  }
}

function schemaDetails(schema: Record<string, unknown>): string[] {
  const details: string[] = [];
  if (Array.isArray(schema.enum) && schema.enum.length > 0) {
    const options = schema.enum.map(String).join(', ');
    details.push(t`Options: ${options}.`);
  }
  const formattedDefault = formatSchemaDefault(schema.default);
  if (formattedDefault !== null) {
    details.push(t`Default: ${formattedDefault}.`);
  }
  return details;
}

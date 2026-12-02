import { describe, expect, it } from 'vitest';
import { columnKindFromRows, mergeFilters, resolveEffectiveSort } from './a2ui-data-table';
import { dataTableComponentSchema } from './a2ui-data-table-catalog';
describe('clio.data-table.v1 schema', () => {
  it('accepts inline rows with columns and refuses rows together with dataUri', () => {
    const inline = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
    });
    expect(inline.success).toBe(true);

    const both = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
      dataUri: 'artifact://artifact_stations01',
    });
    expect(both.success).toBe(false);
  });

  it('requires columns alongside inline rows, but not alongside dataUri', () => {
    const rowsWithoutColumns = dataTableComponentSchema.safeParse({
      rows: [{ station: 'MTA1' }],
    });
    expect(rowsWithoutColumns.success).toBe(false);

    const dataUriWithoutColumns = dataTableComponentSchema.safeParse({
      dataUri: 'artifact://artifact_stations01',
      dataQuery: { columns: ['station'], limit: 10 },
    });
    expect(dataUriWithoutColumns.success).toBe(true);
  });

  it('refuses dataQuery without dataUri', () => {
    const result = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
      dataQuery: { limit: 10 },
    });
    expect(result.success).toBe(false);
  });

  it('requires columns alongside dataQuery.aggregate', () => {
    const result = dataTableComponentSchema.safeParse({
      dataUri: 'artifact://artifact_events01',
      dataQuery: {
        aggregate: { groupBy: ['station'], metrics: [{ column: 'magnitude', fn: 'max' }] },
      },
    });
    expect(result.success).toBe(false);
  });

  it('requires selectionField when selection is bound to a path', () => {
    const unbound = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
    });
    expect(unbound.success).toBe(true);

    const boundWithoutField = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
      selection: { path: '/selection/station' },
    });
    expect(boundWithoutField.success).toBe(false);

    const boundWithField = dataTableComponentSchema.safeParse({
      columns: ['station'],
      rows: [{ station: 'MTA1' }],
      selection: { path: '/selection/station' },
      selectionField: 'station',
    });
    expect(boundWithField.success).toBe(true);
  });
});

describe('mergeFilters', () => {
  it('layers a text and a range filter onto the producer base filter, never replacing it', () => {
    const merged = mergeFilters(
      [{ column: 'status', op: 'eq', value: 'reviewed' }],
      new Map<
        string,
        { kind: 'text'; contains: string } | { kind: 'range'; min?: number; max?: number }
      >([
        ['place', { kind: 'text', contains: 'california' }],
        ['magnitude', { kind: 'range', min: 3, max: undefined }],
      ]),
    );
    expect(merged).toEqual([
      { column: 'status', op: 'eq', value: 'reviewed' },
      { column: 'place', op: 'contains', value: 'california' },
      { column: 'magnitude', op: 'range', value: [3, null] },
    ]);
  });

  it('omits an empty text filter and an empty range', () => {
    const merged = mergeFilters(
      undefined,
      new Map([
        ['place', { kind: 'text' as const, contains: '' }],
        ['magnitude', { kind: 'range' as const, min: undefined, max: undefined }],
      ]),
    );
    expect(merged).toEqual([]);
  });

  it('turns a chosen date range into the exact timestamp bounds used by a referenced view', () => {
    const merged = mergeFilters(
      undefined,
      new Map([
        [
          'observed_at',
          { kind: 'date' as const, min: '2026-10-01', max: '2026-10-02', precision: 'us' as const },
        ],
      ]),
    );
    expect(merged).toEqual([
      {
        column: 'observed_at',
        op: 'range',
        value: ['2026-10-01T00:00:00Z', '2026-10-02T23:59:59.999999Z'],
      },
    ]);
  });
});

describe('columnKindFromRows', () => {
  it('reads number vs. text from the first non-null sampled value', () => {
    const rows = [
      { magnitude: null, place: 'CA' },
      { magnitude: 4.2, place: 'NV' },
    ];
    expect(columnKindFromRows(rows, 'magnitude')).toBe('number');
    expect(columnKindFromRows(rows, 'place')).toBe('text');
  });
});

describe('resolveEffectiveSort', () => {
  it("uses the viewer's own override when set", () => {
    expect(
      resolveEffectiveSort({ column: 'magnitude', desc: false }, [{ column: 'time', desc: true }]),
    ).toEqual([{ column: 'magnitude', desc: false }]);
  });

  it("falls back to the producer's own base sort, unchanged, once the override is cleared", () => {
    expect(resolveEffectiveSort(undefined, [{ column: 'time', desc: true }])).toEqual([
      { column: 'time', desc: true },
    ]);
  });

  it('sends no sort at all when neither the viewer nor the producer named one', () => {
    expect(resolveEffectiveSort(undefined, undefined)).toEqual([]);
  });
});

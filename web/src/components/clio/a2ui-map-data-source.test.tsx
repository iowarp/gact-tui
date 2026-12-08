import { describe, expect, it } from 'vitest';
import { mapComponentSchema } from './a2ui-map-catalog';
import { pointsFromRows } from './map-points';

describe('clio.map.v1 schema', () => {
  it('keeps the schema a plain object so the binder finds the selection binding', () => {
    expect((mapComponentSchema._def as { typeName: string }).typeName).toBe('ZodObject');
    expect(mapComponentSchema.shape.selection).toBeDefined();
  });

  it('accepts inline points and refuses points together with dataUri', () => {
    const inline = mapComponentSchema.safeParse({
      points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
    });
    expect(inline.success).toBe(true);

    const both = mapComponentSchema.safeParse({
      points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
      dataUri: 'artifact://artifact_stations01',
      latitudeField: 'lat',
      longitudeField: 'lon',
      labelField: 'station',
    });
    expect(both.success).toBe(false);

    const neither = mapComponentSchema.safeParse({});
    expect(neither.success).toBe(false);
  });

  it('requires latitudeField/longitudeField/labelField alongside dataUri', () => {
    const missingFields = mapComponentSchema.safeParse({
      dataUri: 'artifact://artifact_stations01',
    });
    expect(missingFields.success).toBe(false);

    const withFields = mapComponentSchema.safeParse({
      dataUri: 'artifact://artifact_stations01',
      latitudeField: 'lat',
      longitudeField: 'lon',
      labelField: 'station',
    });
    expect(withFields.success).toBe(true);
  });

  it('accepts distinct filter fields on referenced maps only', () => {
    const base = {
      dataUri: 'artifact://artifact_stations01',
      latitudeField: 'lat',
      longitudeField: 'lon',
      labelField: 'station',
    };
    expect(
      mapComponentSchema.safeParse({ ...base, filterFields: ['campaign', 'temperature'] }).success,
    ).toBe(true);
    expect(
      mapComponentSchema.safeParse({ ...base, filterFields: ['campaign', 'campaign'] }).success,
    ).toBe(false);
    expect(
      mapComponentSchema.safeParse({
        points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
        filterFields: ['campaign'],
      }).success,
    ).toBe(false);
  });

  it('refuses dataQuery without dataUri', () => {
    const result = mapComponentSchema.safeParse({
      points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
      dataQuery: { limit: 10 },
    });
    expect(result.success).toBe(false);
  });

  it('requires selectionField when selection is bound to a path', () => {
    const boundWithoutField = mapComponentSchema.safeParse({
      points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
      selection: { path: '/selection/stations' },
    });
    expect(boundWithoutField.success).toBe(false);

    const boundWithField = mapComponentSchema.safeParse({
      points: [{ id: 's1', label: 'Station 1', latitude: 1, longitude: 2 }],
      selection: { path: '/selection/stations' },
      selectionField: 'id',
    });
    expect(boundWithField.success).toBe(true);
  });
});

describe('pointsFromRows', () => {
  it('maps rows to points by the producer field names, synthesizing an id when idField is absent', () => {
    const points = pointsFromRows(
      [
        { lat: 34.1, lon: -118.3, station: 'GNSS01', place: 'LA' },
        { lat: 37.9, lon: -122.6, station: 'GNSS02', place: 'Mount Tam' },
      ],
      { latitudeField: 'lat', longitudeField: 'lon', labelField: 'station', detailField: 'place' },
    );
    expect(points).toEqual([
      {
        id: 'row-0',
        rowIndex: 0,
        label: 'GNSS01',
        latitude: 34.1,
        longitude: -118.3,
        detail: 'LA',
        category: undefined,
        value: undefined,
        selectionValue: undefined,
      },
      {
        id: 'row-1',
        rowIndex: 1,
        label: 'GNSS02',
        latitude: 37.9,
        longitude: -122.6,
        detail: 'Mount Tam',
        category: undefined,
        value: undefined,
        selectionValue: undefined,
      },
    ]);
  });

  it('skips a row with a non-finite coordinate or a missing label instead of drawing it wrong', () => {
    const points = pointsFromRows(
      [
        { lat: 'not-a-number', lon: -118.3, station: 'GNSS01' },
        { lat: 37.9, lon: -122.6, station: null },
        { lat: 40, lon: -100, station: 'GNSS03' },
      ],
      { latitudeField: 'lat', longitudeField: 'lon', labelField: 'station' },
    );
    expect(points).toHaveLength(1);
    expect(points[0]!.label).toBe('GNSS03');
  });

  it('carries the selectionField column into selectionValue, independent of id/label/category', () => {
    const points = pointsFromRows(
      [{ lat: 34.1, lon: -118.3, station: 'GNSS01', event_id: 'evt-42' }],
      {
        latitudeField: 'lat',
        longitudeField: 'lon',
        labelField: 'station',
        idField: 'station',
        selectionField: 'event_id',
      },
    );
    expect(points[0]!.id).toBe('GNSS01');
    expect(points[0]!.selectionValue).toBe('evt-42');
  });
});

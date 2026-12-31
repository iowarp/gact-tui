import { useMemo } from 'react';
import { Skeleton } from '../react/skeleton.js';
import { LoadingFeedback, LoadingFailure } from '../react/loading-feedback.js';
import { useAutoDatasetSelection } from './auto-dataset-selection.js';
import type { A2UIAccessibility } from './a2ui-accessibility.js';
import { ClioScientificMap } from './a2ui-map.js';
import { useArtifactText } from './artifact-text-query.js';
import { buildZoneReference } from './data-zone-reference.js';
import { parseMapGeoJson } from './map-geojson.js';
import { parseSelectionState, type SelectionWriter } from './selection-state.js';
import { downloadBlob, filenameStemFromTitle } from './surface-export.js';
import type { SurfaceExportFormat } from './surface-toolbar.js';
import { artifactIdFromDataUri } from './table-query-rows.js';
import type { MapCameraProps } from './map-camera.js';
import { plural, t } from '@lingui/core/macro';

interface GeoJsonSourceProps extends MapCameraProps {
  accessibility?: A2UIAccessibility;
  action?: () => void;
  actionLabel?: string;
  categoryField?: string;
  componentId?: string;
  detailField?: string;
  geojsonUri: string;
  labelField?: string;
  selected?: string;
  selection?: unknown;
  selectionField?: string;
  setSelection?: SelectionWriter;
  title?: string;
  valueField?: string;
  valueLabel?: string;
  valueUnit?: string;
}

/** Read a registered GeoJSON artifact and present its geometry, legend, and feature selection. */
export function ClioMapGeoJsonSource({
  geojsonUri,
  labelField,
  detailField,
  categoryField,
  valueField,
  valueLabel,
  selectionField,
  selection,
  setSelection,
  title = t`Locations`,
  ...rest
}: GeoJsonSourceProps) {
  const artifact = useArtifactText(geojsonUri);
  const autoSelection = useAutoDatasetSelection(geojsonUri);
  const effectiveSelectionField = selectionField ?? '__row';
  const effectiveSelection = setSelection ? selection : autoSelection.selection;
  const effectiveSetSelection = setSelection ?? autoSelection.setSelection;
  const parsed = useMemo(() => {
    if (!artifact.text) return { data: undefined, error: '' };
    try {
      return {
        data: parseMapGeoJson(artifact.text, {
          categoryField,
          detailField,
          labelField,
          selectionField: effectiveSelectionField,
          valueField,
        }),
        error: '',
      };
    } catch (error) {
      return { data: undefined, error: error instanceof Error ? error.message : String(error) };
    }
  }, [artifact.text, categoryField, detailField, labelField, effectiveSelectionField, valueField]);
  if (artifact.error || parsed.error) {
    return (
      <LoadingFailure
        title={t`Map unavailable`}
        detail={artifact.error || parsed.error}
        onRetry={artifact.error ? artifact.retry : undefined}
      />
    );
  }
  if (!parsed.data) {
    return (
      <LoadingFeedback label={t`Loading ${title} map…`} variant="skeleton">
        <Skeleton className="h-[26rem] w-full rounded-none" />
      </LoadingFeedback>
    );
  }
  const { collection, points, bounds } = parsed.data;
  const selectedValues = parseSelectionState(effectiveSelection)?.values;
  const selected = selectedValues?.length
    ? points.filter((point) => selectedValues.includes(point.selectionValue ?? -1))
    : [];
  const totalText = points.length.toLocaleString();
  const reference = () =>
    buildZoneReference({
      componentLabel: title,
      datasetLabel: artifactIdFromDataUri(geojsonUri) ?? geojsonUri,
      filters: [],
      previewColumns: ['id', 'label', 'category', 'value'],
      previewRows: (selected.length ? selected : points).slice(0, 5).map((point) => ({
        id: point.id,
        label: point.label,
        category: point.category,
        value: point.value,
      })),
      query: {
        geojsonUri,
        ...(selected.length
          ? {
              selection: {
                field: effectiveSelectionField,
                values: selected.map((point) => point.selectionValue),
              },
            }
          : {}),
      },
      zoneDescription: selected.length
        ? plural(selected.length, {
            one: `# selected feature of ${totalText}`,
            other: `# selected features of ${totalText}`,
          })
        : plural(points.length, {
            one: 'the filtered current view (# feature)',
            other: 'the filtered current view (# features)',
          }),
    });
  const exportFormats: SurfaceExportFormat[] = [
    {
      id: 'geojson',
      label: t`GeoJSON data`,
      run: () =>
        downloadBlob(
          new Blob([JSON.stringify(collection)], { type: 'application/geo+json' }),
          `${filenameStemFromTitle(title)}.geojson`,
        ),
    },
  ];
  return (
    <div className="grid min-w-0 gap-2">
      {artifact.refreshing ? <LoadingFeedback label={t`Updating map…`} /> : null}
      <ClioScientificMap
        {...rest}
        dataCapabilities={{ buildReference: reference, exportFormats }}
        geometry={collection}
        geometryBounds={bounds}
        points={points}
        selection={effectiveSelection}
        selectionField={effectiveSelectionField}
        setSelection={effectiveSetSelection}
        title={title}
        valueLabel={valueLabel ?? valueField}
      />
    </div>
  );
}

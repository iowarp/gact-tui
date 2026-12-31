import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { createElement, lazy, Suspense } from 'react';
import { z } from 'zod';
import { Skeleton } from '../react/skeleton.js';
import { ViewerFileGate } from './viewer-file-gate.js';
import { viewerFileUriSchema } from './viewer-file-schema.js';
import { refinedStrictObject } from './a2ui-refined-schema.js';
import { isBoundToPath } from './selection-state.js';

const LazyRasterViewport = lazy(() =>
  import('./a2ui-raster-viewport.js').then((module) => ({ default: module.ClioRasterViewport })),
);

export const rasterViewportSchema = refinedStrictObject(
  {
    // Literal or bound; the gate checks the resolved value is a registered artifact.
    rasterUri: viewerFileUriSchema,
    title: CommonSchemas.DynamicString.optional(),
    variable: z.string().optional(),
    band: z.number().int().min(1).optional(),
    // A second, integer variable of the same store, drawn over the grid by category.
    overlay: z
      .object({
        variable: z.string().min(1).max(256),
        opacity: z.number().min(0).max(1).optional(),
      })
      .strict()
      .optional(),
    // Bound to /selection/<key>: the frame of the variable's leading dimension to draw.
    selection: CommonSchemas.DynamicValue.optional(),
    selectionField: z.string().optional(),
    colormap: z.enum(['viridis', 'magma', 'plasma', 'cividis', 'turbo', 'grayscale']).optional(),
    unit: z.string().optional(),
    height: z.number().int().min(160).max(2000).optional(),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  },
  (value, context) => {
    if (isBoundToPath(value.selection) && !value.selectionField) {
      context.addIssue({
        code: 'custom',
        path: ['selectionField'],
        // i18n-ignore: validation message returned to the agent
        message: 'selectionField is required when selection is bound',
      });
    }
  },
);

/** Protocol adapter for a registered grid sampled by the raster-query route. */
export const ClioRasterViewportCatalogComponent = createComponentImplementation(
  { name: 'clio.raster-viewport.v1', schema: rasterViewportSchema },
  ({ props, context }) =>
    createElement(
      ViewerFileGate,
      { noun: 'raster view', files: [props.rasterUri], height: props.height },
      createElement(
        Suspense,
        { fallback: createElement(Skeleton, { 'aria-busy': true, className: 'h-80' }) },
        // A new file is a new grid: keyed by it, the view starts from the full extent.
        createElement(LazyRasterViewport, {
          ...props,
          key: props.rasterUri,
          componentId: context.componentModel.id,
        }),
      ),
    ),
);

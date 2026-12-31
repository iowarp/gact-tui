import type { Artifact, ClioRepository } from '@clio/core/v3';
import type { ComponentType } from 'react';
import type { MeshReaders } from '../mesh/formats.js';
import type { DataZoneReference } from './data-zone-reference.js';
import type { A2uiReferenceFailure } from './reference-failure.js';
import type { ViewSelection } from './view-selection.js';

/**
 * What the A2UI renderer needs from where it draws. The components know nothing of a
 * repository, a router or a store: the app gives them this over its own, and a plugin's page
 * over the messages of its view (`page/a2ui-host.ts`).
 *
 * Names that start with `use` are hooks. They read their own part, so a component draws
 * again only when what it uses is another.
 */
export interface A2uiHost {
  /** Data by reference, and the name under which it is kept: two sources never share a read. */
  useData: () => { scope: string; source: A2uiDataSource };
  /**
   * Whether the host can save a file for the person. A plugin's page cannot: its frame offers
   * the formats the page declares (`controls.exports`), so the surfaces leave Download out.
   */
  downloads: boolean;
  /** The host has no network: a map draws its own outlines instead of asking for tiles. */
  useOffline: () => boolean;

  /** Follow a link the person pressed. */
  openLink: (url: string, options?: OpenLinkOptions) => void;
  /** Whether a page on CLIO's own computer (`http://127.0.0.1:…`) can be opened from here. */
  opensLoopback: () => boolean;
  /** What a link's hover name adds about where it opens. */
  linkHint: (kind: 'link' | 'sign-in') => string | undefined;
  /** Open an artifact by its address. `false`: it is not available here. */
  openArtifact: (uri: string) => boolean;
  /** Open a study view or a dashboard, with a selection in it. `false`: not from here. */
  openView: (view: string, selection?: ViewSelection) => boolean;
  /** Folders a diagram's node may link to. */
  useFolderLinks: () => FolderLinks | undefined;

  /** Attach a data zone to the person's message; `undefined` where there is none. */
  useDataReference: () => ((zone: DataZoneReference) => (() => void) | undefined) | undefined;
  /** Mark regions of the drawn surface, to comment on them. */
  useRegionCapture: () => RegionCapture | undefined;
  /** Add what is selected to the conversation's attention set. */
  useAttention: () => SurfaceAttention | undefined;

  /** The decoders of a mesh that are not in the renderer. */
  meshReaders: MeshReaders;
  /** Told when the view is on screen again after an interruption. Answers a function that stops it. */
  onReturn: (returned: () => void) => () => void;
  /** What the running agent is called. */
  agentName: string;
  parts: A2uiParts;
}

/** Reads by reference. An implementation refuses what it cannot read, with the reason. */
export type A2uiDataSource = Pick<
  ClioRepository,
  | 'artifactGridInfo'
  | 'artifactRasterQuery'
  | 'artifactSectionQuery'
  | 'artifactTableExport'
  | 'artifactTableQuery'
  | 'artifactTileBytes'
  | 'readA2uiReferenceBytes'
  | 'readArtifactBytes'
  | 'readArtifactText'
  | 'resolveA2uiReference'
  | 'streamContent'
  | 'studyTableQuery'
  | 'watchStream'
>;

/** Parts of a component that the host draws in its own way. */
export interface A2uiParts {
  /** Markdown whose links and pictures the host can resolve. */
  Markdown: ComponentType<{ children: string; className?: string; isAnimating?: boolean }>;
  ArtifactCard: ComponentType<{
    artifact: Artifact;
    onOpen?: () => void;
    preview?: boolean;
  }>;
  /** A live view that closed, in the place of its picture. */
  ClosedView: ComponentType<{
    fallbackName?: string;
    record: NonNullable<A2uiReferenceFailure['closedView']>;
  }>;
}

export interface OpenLinkOptions {
  /** Outside CLIO, in the person's own browser. */
  external?: boolean;
  newTab?: boolean;
  onOpenError?: (error: unknown) => void;
}

export interface FolderLinks {
  open: (path: string) => void;
  available: (path: string) => boolean;
}

/** A part of a surface to take a picture of. */
export interface CaptureTarget {
  element: HTMLElement;
  componentId?: string;
  title: string;
  reference?: () => { summary: string; query?: unknown };
  /** The whole surface this part sits in (a dashboard around a chart), offered instead. */
  wider?: CaptureTarget;
}

export interface RegionCapture {
  allowed: boolean;
  start: (target: CaptureTarget) => void;
  selectingComponentId?: string;
}

export interface SurfaceAttention {
  structured: (componentId: string | undefined, query: unknown, label: string) => Promise<void>;
}

let host: A2uiHost | undefined;
let given: Partial<A2uiHost> = {};

/**
 * Give the renderer its host. The app gives most of it at its entry point and the parts with
 * its catalog, so a window that draws no surface does not load them.
 */
export function provideA2uiHost(next: Partial<A2uiHost>): void {
  given = { ...given, ...next, parts: { ...given.parts, ...next.parts } as A2uiParts };
  host = given as A2uiHost;
}

/** The host, for code outside React (a catalog's functions). */
export function a2uiHost(): A2uiHost {
  if (!host) throw new Error('The A2UI renderer has no host: call provideA2uiHost first.');
  return host;
}

/** The host's data source, and the scope its reads are kept under. */
export const useA2uiData: A2uiHost['useData'] = () => a2uiHost().useData();

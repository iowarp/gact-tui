export type DocumentProfile =
  | 'markdown'
  | 'pdf'
  | 'latex'
  | 'html-static'
  | 'ooxml-word'
  | 'ooxml-sheet'
  | 'ooxml-slides'
  | 'odf-text'
  | 'odf-sheet'
  | 'odf-slides'
  | 'old-word'
  | 'old-sheet'
  | 'old-slides'
  | 'image'
  | 'binary';

export type DocumentAnchorProfile =
  | 'text-quote'
  | 'pdf-quad'
  | 'dom'
  | 'sheet-range'
  | 'slide-shape'
  | 'native-comment'
  | 'source-map'
  | 'region';

/**
 * Which text of a file a quote was selected in: the file as it is written, its markup
 * included, or as a page shows it.
 */
export type QuotedText = 'source' | 'rendered';

export interface DocumentAnchor {
  profile: DocumentAnchorProfile;
  exact?: string;
  prefix?: string;
  suffix?: string;
  /** The text `exact`, `prefix`, `suffix`, `start` and `end` are of. */
  quoted_from?: QuotedText;
  source_path?: string;
  start?: number;
  end?: number;
  page_index?: number;
  quads?: number[][];
  selector?: string;
  stable_id?: string;
  sheet?: string;
  cell_range?: string;
  slide_id?: string;
  shape_id?: string;
  native_comment_id?: string;
  /** A region's normalized [x, y, width, height]; an element's box in CSS pixels. */
  rect?: number[];
  natural_width?: number;
  natural_height?: number;
  crop_asset?: string;
  tag?: string;
  text_excerpt?: string;
  html_excerpt?: string;
  /** A picked image's source (its `currentSrc`), beside its selector. */
  src?: string;
  viewport_width?: number;
  source?: Record<string, unknown>;
}

/** Something of a document that its PDF does not show. */
export interface DocumentOmission {
  /** What it is: `chart`, `picture`, or the converter's own words for a rarer part. */
  kind: string;
  /** Why it was left out: the service's sentence, in English. */
  reason: string;
  /** What `places` names. */
  unit: 'page' | 'sheet' | 'slide';
  /** The pages, sheets or slides it is on; empty when that is not known. */
  places: string[];
}

/** A script of a document that no font of the service's computer has. */
export interface DocumentMissingScript {
  /** Its name in English, such as `Chinese`; `symbol`, or `other` for what is in none. */
  script: string;
  /** How many different characters of it the PDF shows as question marks. */
  characters: number;
  /** A free font that has it; empty for `other`. */
  font: string;
}

/** What a PDF made from a document lacks. The lists are empty for any other file. */
export interface DocumentLacks {
  /** Characters no font of the service's computer has; the PDF shows a question mark for each. */
  missing_characters: string[];
  /** The scripts they are of, the one with the most of them first. */
  missing_scripts: DocumentMissingScript[];
  /** A font for one of them was installed since: a PDF made again has what this one lacks. */
  can_render_again: boolean;
  omitted: DocumentOmission[];
}

/** What an old file has and the modern copy of it has not. */
export type DocumentLossKind =
  | 'tracked_changes'
  | 'tracked_changes_kept'
  | 'tracked_changes_unchecked'
  | 'comment_ranges'
  | 'form_fields'
  | 'contents_lists'
  | 'protection'
  | 'text_boxes'
  | 'chart_labels'
  | 'conditional_formats'
  | 'drop_down_lists'
  | 'input_rules'
  | 'filters'
  | 'mixed_cell_text'
  | 'named_styles'
  | 'controls'
  | 'skipped_sheets'
  | 'formulas'
  | 'speaker_notes'
  | 'transitions'
  | 'animations'
  | 'links'
  | 'title_boxes'
  | 'macros'
  | 'document_properties'
  | 'unchecked';

export interface DocumentLoss {
  /** A newer service may name one this list has not. */
  kind: DocumentLossKind;
  count: number;
  /** The service's own words, in English. */
  message: string;
  /** What `places` names; absent for what has no place. */
  unit?: DocumentOmission['unit'];
  places: string[];
}

/** A modern copy of an old workspace file. */
export interface ModernCopy {
  workspace_id: string;
  /** The copy, in the workspace. */
  path: string;
  name: string;
  /** The old file, which stays as it is. */
  source: string;
  not_carried_over: DocumentLoss[];
  /** Why its history could not be recorded; absent when it was. */
  unrecorded?: string;
}

export interface DocumentManifest extends DocumentLacks {
  artifact_id: string;
  workspace_id: string;
  name: string;
  version: number;
  sha256: string;
  mime_type: string;
  profile: DocumentProfile;
  content_url: string;
  anchors: DocumentAnchorProfile[];
  native_open: boolean;
  rendition_formats: string[];
  pdf_rendition_artifact_id?: string;
  /** The workspace path of a file a modern copy can be made of; empty for any other. */
  copy_source: string;
  /** Of a modern copy: the name of the old file, and what of it is not here. */
  made_from: string;
  not_carried_over: DocumentLoss[];
  /** Its file in the workspace, which the pictures it names lie beside. */
  path?: string;
  provenance: Record<string, unknown>;
}

export interface ArtifactReview {
  id: string;
  session_id: string;
  workspace_id: string;
  artifact_id: string;
  artifact_name: string;
  artifact_version: number;
  artifact_sha256: string;
  anchor: DocumentAnchor;
  text: string;
  status: 'draft' | 'queued' | 'dispatched' | 'human-note' | 'failed' | 'stale' | 'discarded';
  native: boolean;
  native_text_hash?: string;
  idempotency_key?: string;
  message_id?: string;
  created_at: string;
  error?: string;
  /** `S1`, `S2`, ...: the mark's label, the same in the viewer, the list and the agent's text. */
  label?: string;
  session_key?: string;
  send_to_agent?: boolean;
  reply_text?: string;
  reply_message_id?: string;
  reply_version_artifact_id?: string;
  reply_error?: string;
  anchor_state?: 'current' | 'moved' | 'outdated';
  /** Why the thread's own version could not be read when it was re-anchored (it is then outdated). */
  anchor_error?: string;
  current_artifact_id?: string;
  current_anchor?: DocumentAnchor;
  updated_at?: string;
}

export interface DocumentWorkingCopy {
  id: string;
  session_id: string;
  workspace_id: string;
  artifact_name: string;
  base_artifact_id: string;
  head_artifact_id: string;
  base_version: number;
  head_version: number;
  base_sha256: string;
  last_sha256: string;
  path: string;
  writable: boolean;
  auto_checkpoint: boolean;
  status: 'active' | 'conflict' | 'closed' | 'missing' | 'error';
  created_at: string;
  updated_at: string;
  last_checkpoint_at?: string;
  conflict_head_artifact_id?: string;
  conflict_candidate_sha256?: string;
  error?: string;
  native_comment_fingerprints: string[];
}

export interface DocumentRendition {
  source_artifact_id: string;
  converter: string;
  artifact: DocumentManifest;
}

/** A PDF of one workspace file's exact bytes, made without a conversation. */
export interface WorkspaceFilePreview extends DocumentLacks {
  workspace_id: string;
  path: string;
  name: string;
  source_sha256: string;
  pdf_sha256: string;
  pdf_bytes: number;
  /** Serves the PDF; it names the source bytes, so re-ask when the file may have changed. */
  content_url: string;
  /** An earlier preview or agent render of the same bytes was reused. */
  reused: boolean;
  /** The file's path when a modern copy can be made of it; empty for any other. */
  copy_source: string;
  /** As in a `DocumentManifest`. */
  made_from: string;
  not_carried_over: DocumentLoss[];
}

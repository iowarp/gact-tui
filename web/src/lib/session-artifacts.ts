import type {
  Artifact,
  ArtifactDetail,
  ArtifactRecord,
  ArtifactVersion,
  SessionArtifactListing,
} from '@clio/core/v3';
import { artifactDeliverables } from './artifact-presentation';

/** Preserve immutable versions for transcript links, independently of the head-only asset list. */
export function sessionArtifactVersionEntities(
  listing: SessionArtifactListing,
  sessionId: string,
): Artifact[] {
  const versions = new Map<string, Artifact>();
  for (const relation of ['produced', 'used'] as const) {
    for (const record of relation === 'produced' ? listing.artifacts : listing.used) {
      for (const version of record.versions) {
        if (!versions.has(version.artifact_id))
          versions.set(
            version.artifact_id,
            artifactVersionEntity(record, version, sessionId, relation),
          );
      }
    }
  }
  return [...versions.values()];
}

/** Projects authoritative registry records into the normalized artifact shape used by the UI. */
export function sessionArtifactEntities(
  listing: SessionArtifactListing | undefined,
  transcriptArtifacts: readonly Artifact[],
  sessionId: string,
): Artifact[] {
  const artifacts = new Map<string, Artifact>();
  const artifactIds = new Set<string>();
  if (listing) {
    for (const record of listing.artifacts) {
      const artifact = artifactRecordHead(record, sessionId, 'produced');
      if (artifact) {
        artifacts.set(recordKey(record), artifact);
        artifactIds.add(artifact.id);
      }
    }
    for (const record of listing.used) {
      const key = recordKey(record);
      if (artifacts.has(key)) continue;
      const artifact = artifactRecordHead(record, sessionId, 'used');
      if (artifact) {
        artifacts.set(key, artifact);
        artifactIds.add(artifact.id);
      }
    }
  }
  for (const artifact of transcriptArtifacts) {
    const key = `${artifact.workspace_id ?? ''}:${artifact.name.toLocaleLowerCase()}`;
    if (!artifacts.has(key) && !artifactIds.has(artifact.id)) {
      artifacts.set(key, { ...artifact, session_relation: 'produced' });
      artifactIds.add(artifact.id);
    }
  }
  return artifactDeliverables([...artifacts.values()]);
}

/** Projects one authoritative artifact detail response into a canvas entity. */
export function artifactDetailEntity(detail: ArtifactDetail, sessionId: string): Artifact {
  const artifact = artifactRecordHead(detail.artifact, sessionId, 'used');
  if (!artifact)
    throw new Error(`Artifact ${detail.artifact.head_artifact_id} has no readable version.`);
  return artifact;
}

/** Resolve the exact immutable version referenced by a transcript message. */
export function artifactDetailVersionEntity(
  detail: ArtifactDetail,
  artifactId: string,
  sessionId: string,
): Artifact {
  const version = detail.artifact.versions.find(
    (candidate) => candidate.artifact_id === artifactId,
  );
  if (!version) throw new Error(`Artifact ${artifactId} has no readable version.`);
  return artifactVersionEntity(detail.artifact, version, sessionId, 'produced');
}

/** The newest version of an artifact, or none it can read. */
export function artifactRecordHead(
  record: ArtifactRecord,
  sessionId: string,
  relation: 'produced' | 'used',
): Artifact | undefined {
  const version =
    record.versions.find((candidate) => candidate.artifact_id === record.head_artifact_id) ??
    record.versions.toSorted((left, right) => right.version - left.version)[0];
  if (!version) return undefined;
  return artifactVersionEntity(record, version, sessionId, relation);
}

function artifactVersionEntity(
  record: ArtifactRecord,
  version: ArtifactVersion,
  sessionId: string,
  relation: 'produced' | 'used',
): Artifact {
  return {
    id: version.artifact_id,
    session_id: sessionId,
    workspace_id: record.workspace_id,
    name: record.name,
    media_type: version.media_type || mediaTypeForArtifact(record.name, record.kind),
    uri: version.uri,
    fetch_path: version.fetch_url,
    custody: version.custody,
    sha256: version.sha256,
    size: version.size_bytes,
    version: version.version,
    created_at: version.created_at,
    session_relation: relation,
    producer: version.producer,
  };
}

function recordKey(record: ArtifactRecord): string {
  return `${record.workspace_id}:${record.name.toLocaleLowerCase()}`;
}

function mediaTypeForArtifact(name: string, kind: string): string {
  const extension = name.split('.').at(-1)?.toLocaleLowerCase();
  const byExtension: Record<string, string> = {
    avif: 'image/avif',
    csv: 'text/csv',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    gif: 'image/gif',
    geojson: 'application/geo+json',
    html: 'text/html',
    jpeg: 'image/jpeg',
    jpg: 'image/jpeg',
    json: 'application/json',
    md: 'text/markdown',
    parquet: 'application/vnd.apache.parquet',
    pdf: 'application/pdf',
    pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    png: 'image/png',
    svg: 'image/svg+xml',
    tsv: 'text/tab-separated-values',
    txt: 'text/plain',
    webp: 'image/webp',
    xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    yaml: 'application/yaml',
    yml: 'application/yaml',
    zip: 'application/zip',
  };
  if (extension && byExtension[extension]) return byExtension[extension];
  if (kind === 'document') return 'text/plain';
  if (kind === 'plot' || kind === 'image') return 'image/png';
  return 'application/octet-stream';
}

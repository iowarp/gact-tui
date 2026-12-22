/**
 * Generated from clio-schemas JSON Schema. Do not edit by hand.
 * Source: connected_source.json
 */
import { z } from 'zod';
import type { ConnectedSource } from './_models.js';

export const connectedSourceGeneratedSchema: z.ZodType<ConnectedSource> = z
  .object({
    capabilities: z
      .object({
        browse: z.boolean().default(true),
        conditional_write: z.boolean().default(false),
        download: z.boolean().default(true),
        link_folder: z.boolean().default(false),
        native_transfer: z.boolean().default(false),
        note_read: z.boolean().default(false),
        note_relations: z.boolean().default(false),
        note_search: z.boolean().default(false),
        note_write: z.boolean().default(false),
        read_only_mount: z.boolean().default(false),
        revision_check: z.boolean().default(false),
        search: z.boolean().default(false),
        supported_modes: z.array(z.enum(['read_only', 'working_copy', 'write_enabled'])).optional(),
        unavailable_reasons: z.record(z.string()).optional(),
        writable_folder: z.boolean().default(false),
      })
      .strict(),
    connection: z.enum(['provider', 'local_vault', 'headless_sync']).default('provider'),
    credential_location: z
      .union([
        z
          .object({
            backend: z.enum([
              'os_keyring',
              'encrypted_file',
              'owner_file',
              'memory',
              'environment',
              'external_cli',
              'remote_broker',
              'policy_blocked',
            ]),
            detail: z.string().default(''),
            locked: z.boolean().default(false),
            policy_locked: z.boolean().default(false),
            scope: z.string().default(''),
            store_label: z.string().min(1),
            swarm: z
              .union([
                z
                  .object({
                    can_toggle: z.boolean().default(true),
                    duration_seconds: z.union([z.number().int().gte(1), z.null()]).default(null),
                    enabled: z.boolean().default(true),
                    provider_id: z.string().min(1),
                    provider_title: z.string().min(1),
                    reason: z.string().default(''),
                    reason_code: z
                      .union([
                        z.enum([
                          'claude_terms',
                          'host_cloud_signin',
                          'github_app_rotation',
                          'local_only',
                          'policy_disabled',
                          'user_disabled',
                          'custom',
                        ]),
                        z.null(),
                      ])
                      .default(null),
                    state: z.enum([
                      'copied_forever',
                      'copied_until',
                      'renews_itself',
                      'renews_until',
                      'session_per_machine',
                      'needs_home',
                      'off',
                    ]),
                    until: z.union([z.string(), z.null()]).default(null),
                  })
                  .strict(),
                z.null(),
              ])
              .default(null),
          })
          .strict(),
        z.null(),
      ])
      .default(null),
    id: z.string().min(1),
    label: z.string().min(1),
    local_path: z.union([z.string(), z.null()]).default(null),
    materialization: z
      .enum(['not_materialized', 'transferring', 'ready', 'stale', 'failed'])
      .default('not_materialized'),
    mode: z.enum(['read_only', 'working_copy', 'write_enabled']).default('read_only'),
    operation_id: z.union([z.string(), z.null()]).default(null),
    owner: z.object({ clio_id: z.string().min(1), host_id: z.string().min(1) }).strict(),
    provider: z.enum([
      'local',
      'sftp',
      'google_drive',
      'globus',
      'github',
      'obsidian',
      'ndp',
      's3',
    ]),
    revision: z.union([z.string(), z.null()]).default(null),
    root: z.string().min(1),
    schema_version: z.literal(1).default(1),
    source_kind: z.enum(['files', 'knowledge']).default('files'),
    workspace_id: z.union([z.string(), z.null()]).default(null),
  })
  .strict();

import {
  pageSavedSchema,
  pluginViewerListSchema,
  proposalReviewSchema,
  viewOpeningSchema,
  viewRenewalSchema,
  viewSaveOutcomeSchema,
  type PageSaved,
  type PluginViewerList,
  type ProposalReview,
  type ViewAccessAnswer,
  type ViewHostAnswer,
  type ViewOpening,
  type ViewOpeningRequest,
  type ViewProposalRequest,
  type ViewRenewal,
  type ViewSaveOutcome,
  type ViewSaveRequest,
} from './plugin-view-contract.js';
import {
  decodeViewResult,
  type JsonValue,
  type PageCapability,
  type ViewParams,
  type ViewResult,
} from './view-protocol.js';
import { WorkspaceFileRepository } from './workspace-file-repository.js';
import type { TransportResponseMeta } from './transport.js';

/** One opening, as its routes name it. */
export type ViewAddress = Pick<ViewOpening, 'id' | 'workspace_id'>;

/**
 * What a data function gave, with the tag that asks for it again only when it is another.
 * `follow` is the key `view.changed` names it by, when the read asked to follow it.
 */
export type ViewDataRead = { etag: string; follow?: string } & (
  | { value: JsonValue }
  | { bytes: ArrayBuffer; mimeType: string; start?: number; size?: number }
);

/**
 * Budget for a tool a page calls: it may wait for the person's answer, or run long. The page
 * stops it by cancelling. Unit: ms.
 */
const PAGE_CALL_TIMEOUT_MS = 30 * 60 * 1000;

/** `X-Clio-Part` of bytes that are a part of something larger: `<start>/<size>`. */
function partOf(header: string | undefined): { start?: number; size?: number } {
  const [, start, size] = /^(\d+)\/(\d+|\*)$/u.exec(header ?? '') ?? [];
  if (start === undefined) return {};
  return { start: Number(start), ...(size === '*' ? {} : { size: Number(size) }) };
}

/** Budget for a proposed file, which may be 256 MiB on its way to a remote agent. Unit: ms. */
const PROPOSED_FILE_TIMEOUT_MS = 10 * 60 * 1000;

const openingsPath = (workspaceId: string) =>
  `/v1/workspaces/${encodeURIComponent(workspaceId)}/views/openings`;
const openingPath = ({ id, workspace_id }: ViewAddress) =>
  `${openingsPath(workspace_id)}/${encodeURIComponent(id)}`;

const proposalPath = (view: ViewAddress, proposal: string) =>
  `${openingPath(view)}/proposals/${encodeURIComponent(proposal)}`;

/** The bytes in a buffer of their own, which can be handed to a page without a copy. */
function ownBuffer(value: unknown): ArrayBuffer {
  if (!(value instanceof Uint8Array)) throw new TypeError('Expected a binary response');
  return value.byteLength === value.buffer.byteLength
    ? (value.buffer as ArrayBuffer)
    : (value.slice().buffer as ArrayBuffer);
}

const viewersPath = (workspaceId: string) =>
  `/v1/workspaces/${encodeURIComponent(workspaceId)}/views/viewers`;
const inSession = (sessionId: string) =>
  sessionId ? `?${new URLSearchParams({ session_id: sessionId })}` : '';

/** Plugin pages: opening one, keeping it open, and what the app reads for it. */
export class ViewRepository extends WorkspaceFileRepository {
  public openView(
    workspaceId: string,
    request: ViewOpeningRequest,
    signal?: AbortSignal,
  ): Promise<ViewOpening> {
    return this.transport.request({
      method: 'POST',
      path: openingsPath(workspaceId),
      body: request,
      decode: (value) => viewOpeningSchema.parse(value),
      signal,
    });
  }

  /**
   * Another lease. `current` is false once another version of the plugin is in use than the page
   * is of. Fails with `view_closed` when the opening has ended.
   */
  public renewView(view: ViewAddress): Promise<ViewRenewal> {
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/renew`,
      decode: (value) => viewRenewalSchema.parse(value),
    });
  }

  /** End the opening. It also finishes when the window is going away. */
  public closeView(view: ViewAddress): Promise<void> {
    return this.transport.request({
      method: 'DELETE',
      path: openingPath(view),
      keepalive: true,
      decode: () => undefined,
    });
  }

  /** The person's answer about a host a page tried to reach. */
  public answerViewHost(view: ViewAddress, answer: ViewHostAnswer): Promise<void> {
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/hosts`,
      body: answer,
      decode: () => undefined,
    });
  }

  /** The person's answer to whether the view's plugin may run with their own access. */
  public answerViewAccess(view: ViewAddress, answer: ViewAccessAnswer): Promise<void> {
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/access`,
      body: answer,
      decode: () => undefined,
    });
  }

  /**
   * Whether the page may use something its plugin does not list. The person is asked when nobody
   * said, so the answer may take as long as they do.
   */
  public allowForView(
    view: ViewAddress,
    capability: PageCapability,
    signal?: AbortSignal,
  ): Promise<ViewResult<'clio/allow'>> {
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/capabilities/${capability}`,
      timeoutMs: PAGE_CALL_TIMEOUT_MS,
      decode: (value) => decodeViewResult('clio/allow', value),
      signal,
    });
  }

  /** One range of a file of the view, as `clio/file/read` asks for it. */
  public readViewFile(
    view: ViewAddress,
    { target, start, length, version }: ViewParams<'clio/file/read'>,
    signal?: AbortSignal,
  ): Promise<ViewResult<'clio/file/read'>> {
    let meta: TransportResponseMeta | undefined;
    return this.transport.request({
      method: 'GET',
      path: `${openingPath(view)}/file?${new URLSearchParams(target)}`,
      headers: {
        Range: `bytes=${start}-${start + length - 1}`,
        ...(version === undefined ? {} : { 'If-Match': `"${version}"` }),
      },
      responseType: 'bytes',
      onResponse: (response) => {
        meta = response;
      },
      decode: (value) => {
        const size = /\/(\d+)$/u.exec(meta?.header('Content-Range') ?? '')?.[1];
        const tag = /^"(.+)"$/u.exec(meta?.etag ?? '')?.[1];
        if (size === undefined || tag === undefined)
          throw new TypeError('The file came without its size or version');
        return {
          // An empty body arrives as no body at all.
          bytes: value === undefined ? new ArrayBuffer(0) : ownBuffer(value),
          size: Number(size),
          version: tag,
          mimeType: meta?.header('X-Clio-Media-Type') ?? 'application/octet-stream',
        };
      },
      signal,
    });
  }

  /**
   * A page saves the person's edits by itself, while the file is still `version`. Fails with
   * `file_changed` when it is another by now.
   */
  public saveViewFile(
    view: ViewAddress,
    { target, version, bytes, summary }: ViewParams<'clio/file/save'>,
    signal?: AbortSignal,
  ): Promise<PageSaved> {
    const query = new URLSearchParams({ ...target, summary, size: String(bytes.byteLength) });
    return this.transport.request({
      method: 'PUT',
      path: `${openingPath(view)}/file?${query}`,
      rawBody: new Uint8Array(bytes),
      headers: {
        'Content-Type': 'application/octet-stream',
        ...(version ? { 'If-Match': `"${version}"` } : {}),
      },
      timeoutMs: PROPOSED_FILE_TIMEOUT_MS,
      decode: (value) => pageSavedSchema.parse(value),
      signal,
    });
  }

  /**
   * A data function's result, or `undefined` when it is still the one `known` names. With
   * `follow`, `view.changed` names its key once something it read is another.
   */
  public readViewData(
    view: ViewAddress,
    { name, args, follow }: ViewParams<'clio/data'>,
    known?: string,
    signal?: AbortSignal,
    /** The id its progress is told under. */
    progress?: string,
  ): Promise<ViewDataRead | undefined> {
    let meta: TransportResponseMeta | undefined;
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/data/${encodeURIComponent(name)}`,
      body: { args, follow, ...(progress === undefined ? {} : { progress }) },
      headers: known === undefined ? undefined : { 'If-None-Match': known },
      // The plugin's first use installs its packages, and the function itself has its own limit.
      timeoutMs: PAGE_CALL_TIMEOUT_MS,
      acceptStatuses: [304],
      responseType: 'bytes',
      onResponse: (response) => {
        meta = response;
      },
      decode: (value) => {
        if (meta?.status === 304) return undefined;
        const read = { etag: meta?.etag ?? '', follow: meta?.header('X-Clio-Follow') || undefined };
        const bytes = value === undefined ? new ArrayBuffer(0) : ownBuffer(value);
        return meta?.header('X-Clio-Data') === 'value'
          ? { ...read, value: JSON.parse(new TextDecoder().decode(bytes)) as JsonValue }
          : {
              ...read,
              bytes,
              mimeType: meta?.header('X-Clio-Media-Type') || 'application/octet-stream',
              ...partOf(meta?.header('X-Clio-Part')),
            };
      },
      signal,
    });
  }

  /**
   * Offer edited files of a page to the person's Save: what they are, then each one's bytes.
   * Answers what saving would change. Nothing is written.
   */
  public async proposeViewFiles(
    view: ViewAddress,
    request: ViewProposalRequest,
    bytes: readonly ArrayBuffer[],
    signal?: AbortSignal,
  ): Promise<ProposalReview> {
    const proposal = await this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/proposals`,
      body: request,
      decode: (value) => (value as { proposal: string }).proposal,
      signal,
    });
    for (const [index, content] of bytes.entries())
      await this.transport.request({
        method: 'PUT',
        path: `${proposalPath(view, proposal)}/files/${index}`,
        rawBody: new Uint8Array(content),
        headers: { 'Content-Type': 'application/octet-stream' },
        timeoutMs: PROPOSED_FILE_TIMEOUT_MS,
        decode: () => undefined,
        signal,
      });
    return this.transport.request({
      method: 'GET',
      path: proposalPath(view, proposal),
      decode: (value) => proposalReviewSchema.parse(value),
      signal,
    });
  }

  /** The person pressed Save. A file that is another by now comes back as a conflict. */
  public saveViewProposal(
    view: ViewAddress,
    proposal: string,
    request: ViewSaveRequest,
  ): Promise<ViewSaveOutcome> {
    return this.transport.request({
      method: 'POST',
      path: `${proposalPath(view, proposal)}/save`,
      body: request,
      timeoutMs: PROPOSED_FILE_TIMEOUT_MS,
      decode: (value) => viewSaveOutcomeSchema.parse(value),
    });
  }

  /** The person does not save it, or the page withdraws it. */
  public dropViewProposal(view: ViewAddress, proposal: string): Promise<void> {
    return this.transport.request({
      method: 'DELETE',
      path: proposalPath(view, proposal),
      decode: () => undefined,
    });
  }

  /**
   * A tool the page calls. It goes through the permissions of the agent's calls, so it may wait
   * for the person. With `progress`, `view.tool.progress` tells how far it is under that id.
   */
  public callViewTool(
    view: ViewAddress,
    call: { name: string; arguments: Record<string, JsonValue>; progress?: string },
    signal?: AbortSignal,
  ): Promise<ViewResult<'tools/call'>> {
    const { name, ...body } = call;
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/tools/${encodeURIComponent(name)}`,
      body,
      timeoutMs: PAGE_CALL_TIMEOUT_MS,
      decode: (value) => decodeViewResult('tools/call', value),
      signal,
    });
  }

  /** An action of an A2UI component on the page: it runs a tool, or is text for a draft. */
  public deliverViewAction(
    view: ViewAddress,
    action: ViewParams<'clio/a2ui/action'>,
    signal?: AbortSignal,
  ): Promise<ViewResult<'clio/a2ui/action'>> {
    return this.transport.request({
      method: 'POST',
      path: `${openingPath(view)}/action`,
      body: action,
      timeoutMs: PAGE_CALL_TIMEOUT_MS,
      decode: (value) => decodeViewResult('clio/a2ui/action', value),
      signal,
    });
  }

  /** Every viewer of the installed and trusted plugins, for `selectViewer` to pick from. */
  public pluginViewers(
    workspaceId: string,
    signal?: AbortSignal,
    /** The conversation, whose own plugins count too. */
    sessionId = '',
  ): Promise<PluginViewerList> {
    return this.transport.request({
      method: 'GET',
      path: `${viewersPath(workspaceId)}${inSession(sessionId)}`,
      decode: (value) => pluginViewerListSchema.parse(value),
      signal,
    });
  }

  /** Keep what opens a type of file for the person; null goes back to CLIO's default. */
  public chooseViewer(
    workspaceId: string,
    choice: { file_type: string; viewer: string | null },
    sessionId = '',
  ): Promise<PluginViewerList> {
    return this.transport.request({
      method: 'PUT',
      path: `${viewersPath(workspaceId)}/choice${inSession(sessionId)}`,
      body: choice,
      decode: (value) => pluginViewerListSchema.parse(value),
    });
  }
}

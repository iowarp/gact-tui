import {
  A2uiExpressionError,
  BASIC_FUNCTIONS,
  OpenUrlApi,
  RegexApi,
  createFunctionImplementation,
} from '@a2ui/web_core/v0_9';
import type { FunctionImplementation } from '@a2ui/web_core/v0_9';
import { checkA2uiUrlScheme, isA2uiLoopbackLink } from '@clio/core/v3';
import { z } from 'zod';
import type { SelectionState } from '@/components/clio/selection-state';
import { openExternalUrl } from '@/tauri/external-url';
import { boundedRegexTest } from './bounded-regex';
import { activeA2uiBrowserLinkRuntime } from './browser-link-runtime';
import { activeA2uiOpenArtifactRuntime } from './kernel-runtime';
import { activeA2uiOpenViewRuntime } from './open-view';
import { t } from '@lingui/core/macro';

/**
 * Catalog FUNCTIONS the kernel renderer implements — split out of
 * `kernel-catalog.tsx` (which owns the JSX component implementations) purely
 * for file size (the 800-line CI ratchet, `scripts/check_frontend_file_size.mjs`).
 */

const openArtifactFunction = createFunctionImplementation(
  {
    name: 'openArtifact',
    returnType: 'void',
    schema: z.object({ uri: z.string() }),
  },
  ({ uri }, context) => {
    // owner decision 11: the same URL-scheme allowlist the kernel media
    // components enforce at render, applied here before anything opens.
    const guard = checkA2uiUrlScheme(uri);
    if (!guard.ok) {
      void context.surface.dispatchError({ code: 'ARTIFACT_UNAVAILABLE', message: guard.reason });
      return;
    }
    const runtime = activeA2uiOpenArtifactRuntime();
    const artifact = runtime?.findArtifact(uri);
    if (!runtime || !artifact) {
      void context.surface.dispatchError({
        code: 'ARTIFACT_UNAVAILABLE',
        message: t`The requested artifact is not available in this session.`,
      });
      return;
    }
    runtime.onOpenArtifact(artifact);
  },
);

/**
 * Overrides the official Basic catalog's `openUrl` (`OpenUrlImplementation`,
 * `@a2ui/web_core`): the library allows both `http:` and `https:` (S8 known
 * gap, `contract/SPEC.md`), but owner decision 11's allowlist
 * (`A2UI_ALLOWED_URL_SCHEMES`) excludes plain `http:`. `KERNEL_FUNCTIONS` is
 * keyed by name, so listing this AFTER `...BASIC_FUNCTIONS` replaces the
 * library's entry rather than adding a second `openUrl`. A blocked scheme
 * reports `VALIDATION_FAILED` (the wire-reportable code, unlike
 * `openArtifact`'s local-only `ARTIFACT_UNAVAILABLE`) since this mirrors the
 * render-time media guard's own resolved-value check, and never calls
 * `window.open` — the desktop shell's opener plugin doesn't intercept a raw
 * `window.open()` call (only anchor clicks), so it just silently did nothing
 * there; `openExternalUrl` is the one path every external open goes through.
 * A failed open reuses `VALIDATION_FAILED` too, since that is currently the
 * only wire-reportable error code the client-to-server schema defines. The
 * one `http:` exception is a loopback link (`isA2uiLoopbackLink`): it names a
 * page on CLIO's computer, so it opens in the conversation's in-app Browser.
 */
const openUrlFunction = createFunctionImplementation(OpenUrlApi, (args, context) => {
  const fail = (error: unknown) => {
    void context.surface.dispatchError({
      code: 'VALIDATION_FAILED',
      // i18n-ignore: a VALIDATION_FAILED message is posted to the agent
      message: error instanceof Error ? error.message : `Could not open ${args.url}.`,
    });
  };
  // A page on CLIO's own computer opens in the shared in-app Browser, which loads from there.
  if (isA2uiLoopbackLink(args.url)) {
    const runtime = activeA2uiBrowserLinkRuntime();
    if (!runtime) {
      void context.surface.dispatchError({
        code: 'VALIDATION_FAILED',
        // i18n-ignore: a VALIDATION_FAILED message is posted to the agent
        message: `Opening ${args.url} needs a conversation with a browser.`,
      });
      return;
    }
    // The Browser view the page was opening in shows a failure, with Try again,
    // and a dialog that asked for it says so when it returns; a second line in
    // the surface would only repeat the raw error.
    runtime.openLink(args.url).catch(() => {});
    return;
  }
  const guard = checkA2uiUrlScheme(args.url);
  if (!guard.ok) {
    void context.surface.dispatchError({ code: 'VALIDATION_FAILED', message: guard.reason });
    return;
  }
  openExternalUrl(args.url).catch(fail);
});

/**
 * Overrides the Basic catalog's `regex` (`RegexImplementation`, `@a2ui/web_core`),
 * which runs `new RegExp(pattern).test(value)` with no bound. Checks run when a
 * component mounts, so a catastrophic model-chosen pattern would block the page
 * (and again on every replay). `boundedRegexTest` refuses the shapes that backtrack
 * without bound; a refused pattern fails the check, as a non-match does, and an
 * invalid one still raises `A2uiExpressionError` like the library's.
 */
const regexFunction = createFunctionImplementation(RegexApi, (args) => {
  let outcome: ReturnType<typeof boundedRegexTest>;
  try {
    outcome = boundedRegexTest(args.pattern, args.value);
  } catch (error) {
    // i18n-ignore: an expression error names the pattern for the developer console
    throw new A2uiExpressionError(`Invalid regex pattern: ${args.pattern}`, 'regex', error);
  }
  if (!outcome.ok) {
    console.warn(`A2UI regex check refused: ${outcome.reason}`);
    return false;
  }
  return outcome.matches;
});

/**
 * `selectData` (clio-workspace/v1): writes the SelectionState
 * `{field, values: rowIds, source: 'selectData'}` at `path`, a
 * `/selection/<key>` pointer, through the calling component's data context —
 * the same write a linked chart, table or map makes through its bound
 * `selection` setter (`components/clio/selection-state.ts`), so every
 * component bound to that path follows it. It stays on the client: nothing
 * is sent to the server. A function only reaches its own surface's data
 * model, so a `surfaceId` naming another surface is refused, not guessed at.
 */
const selectDataFunction = createFunctionImplementation(
  {
    name: 'selectData',
    returnType: 'void',
    schema: z.object({
      path: z
        .string()
        .max(256)
        .regex(/^\/selection\/[^/]+$/u),
      field: z.string().min(1).max(128),
      rowIds: z.array(z.string()).max(10_000),
      surfaceId: z.string().optional(),
    }),
  },
  ({ path, field, rowIds, surfaceId }, context) => {
    if (surfaceId !== undefined && surfaceId !== context.surface.id) {
      void context.surface.dispatchError({
        code: 'VALIDATION_FAILED',
        // i18n-ignore: a VALIDATION_FAILED message is posted to the agent
        message: `selectData can only select on its own surface, not ${surfaceId}.`,
      });
      return;
    }
    const selection: SelectionState = { field, values: [...rowIds], source: 'selectData' };
    context.set(path, selection);
  },
);

const focusWorkflowFunction = createFunctionImplementation(
  {
    name: 'focusWorkflow',
    returnType: 'void',
    schema: z.object({ stepId: z.string() }),
  },
  () => {
    // Highlighting is driven by the bound `selected` data-model path today
    // (see the `Workflow` component in kernel-catalog.tsx); this function
    // resolves locally, matching the old `workflow.focus` local action's scope.
  },
);

/**
 * `openView` (clio-workspace/v1): opens a study view (its `view` entry id) or a
 * dashboard (its `artifact://` URI) from any conversation of the workspace, and
 * applies `selection` there. The workspace page's runtime does the opening; with
 * none (an offline review), it says so instead of opening anything.
 */
const openViewFunction = createFunctionImplementation(
  {
    name: 'openView',
    returnType: 'void',
    schema: z.object({
      view: z.string().regex(/^(e_[0-9a-f]{12}|artifact:\/\/artifact_[A-Za-z0-9_-]+)$/u),
      // `key`, not `path`: an object with a `path` is a data binding A2UI would resolve.
      selection: z
        .object({
          key: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/u),
          field: z.string().min(1).max(128),
          values: z.array(z.string()).max(10_000),
        })
        .optional(),
    }),
  },
  ({ view, selection }, context) => {
    const runtime = activeA2uiOpenViewRuntime();
    if (!runtime) {
      void context.surface.dispatchError({
        code: 'ARTIFACT_UNAVAILABLE',
        message: t`Opening another view needs a live workspace.`,
      });
      return;
    }
    runtime.openView(
      view,
      selection && {
        path: `/selection/${selection.key}`,
        field: selection.field,
        values: selection.values,
      },
    );
  },
);

/**
 * `includes` (clio-workspace/v1): whether `value` is `item`, or a list holding it.
 * A field can switch on with another choice: `enabled` bound to whether a
 * ChoicePicker's value includes the option that needs it.
 */
const includesFunction = createFunctionImplementation(
  {
    name: 'includes',
    returnType: 'boolean',
    schema: z.object({
      value: z.union([z.string(), z.array(z.string())]).nullish(),
      item: z.string(),
    }),
  },
  ({ value, item }) => (Array.isArray(value) ? value.includes(item) : value === item),
);

const KERNEL_FUNCTION_LIST: FunctionImplementation[] = [
  ...BASIC_FUNCTIONS,
  openUrlFunction,
  regexFunction,
  openArtifactFunction,
  selectDataFunction,
  focusWorkflowFunction,
  openViewFunction,
  includesFunction,
];

/** Every kernel function implementation this renderer has, keyed by name. */
export const KERNEL_FUNCTIONS: ReadonlyMap<string, FunctionImplementation> = new Map(
  KERNEL_FUNCTION_LIST.map((fn) => [fn.name, fn]),
);

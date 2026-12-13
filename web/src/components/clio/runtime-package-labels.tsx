import type {
  InfrastructureOperation,
  RuntimeEcosystemState,
  RuntimePackage,
  RuntimePackageActor,
  RuntimePackageHistoryEntry,
} from '@clio/core/v3';
import { AppWindowIcon, BotIcon, PackageIcon, UserIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { vocab } from '@/lib/brand-vocabulary';
import type { InfraStatus } from './infrastructure-row';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/** The place a person knows each ecosystem by. */
export function ecosystemLabel(id: string): string {
  switch (id) {
    case 'python':
      return t`Python packages`;
    case 'npm':
      return t`npm packages`;
    case 'browser':
      return t`Browser`;
    default:
      return id;
  }
}

export function ecosystemIcon(id: string): ReactNode {
  return id === 'browser' ? <AppWindowIcon /> : <PackageIcon />;
}

/** An ecosystem's own row title: the environment, or the browser the tools drive. */
export function ecosystemTitle(id: string): string {
  switch (id) {
    case 'browser':
      return t`Chromium for the browser tools`;
    case 'python':
      return t`Python packages environment`;
    case 'npm':
      return t`npm packages environment`;
    default:
      return id;
  }
}

/** What each ecosystem is for, in one line. */
export function ecosystemPurpose(id: string): string {
  switch (id) {
    case 'python':
      return t`The Python environment ${agent}'s document and data tools run in.`;
    case 'npm':
      return t`The JavaScript packages ${agent}'s document tools use.`;
    case 'browser':
      return t`The Chromium the browser tools drive.`;
    default:
      return '';
  }
}

export function ecosystemStatus(
  state: RuntimeEcosystemState['state'],
  ecosystem?: RuntimeEcosystemState['id'],
): InfraStatus {
  switch (state) {
    case 'ready':
      return { tone: 'success', label: t`Ready` };
    case 'preparing':
      return { tone: 'running', label: t`Preparing` };
    case 'failed':
      return { tone: 'error', label: t`Failed` };
    case 'needs_repair':
      return { tone: 'warning', label: t`Needs repair` };
    case 'missing':
      // Python and npm are prepared on first use; only a missing browser stops tools.
      return ecosystem === 'browser'
        ? { tone: 'warning', label: t`Not installed` }
        : { tone: 'idle', label: t`Not set up yet` };
    default:
      return { tone: 'idle', label: state };
  }
}

/** Who made a change, in words: shipped with CLIO, the agent in a conversation, or you. */
export function actorText(actor: RuntimePackageActor | undefined): string {
  switch (actor?.kind) {
    case 'default':
      return t`Shipped with ${agent}`;
    case 'agent':
      return actor.session_title
        ? t`By ${agent} in ${ph({ conversation: actor.session_title })}`
        : t`By ${agent} during a conversation`;
    case 'person':
      return t`By you`;
    default:
      return t`Not recorded`;
  }
}

/** A change's version and who made it, as one phrase: "1.2.0, by you". */
export function versionAndActor(version: string, actor: RuntimePackageActor | undefined): string {
  switch (actor?.kind) {
    case 'default':
      return t`${ph({ version })}, shipped with ${agent}`;
    case 'agent':
      return actor.session_title
        ? t`${ph({ version })}, by ${agent} in ${ph({ conversation: actor.session_title })}`
        : t`${ph({ version })}, by ${agent} during a conversation`;
    case 'person':
      return t`${ph({ version })}, by you`;
    default:
      return version;
  }
}

export function actorIcon(actor: RuntimePackageActor | undefined): ReactNode {
  switch (actor?.kind) {
    case 'agent':
      return <BotIcon />;
    case 'person':
      return <UserIcon />;
    default:
      return <PackageIcon />;
  }
}

/**
 * The name a row shows. The published name wins when it only differs in case
 * (Chromium, PyYAML); otherwise the normalized name keeps the row and its
 * history under one name.
 */
export function packageTitle(item: RuntimePackage): string {
  return item.display_name && item.display_name.toLowerCase() === item.name.toLowerCase()
    ? item.display_name
    : item.name;
}

/** The published name, when it reads differently from the row's title. */
export function packageInstalledAs(item: RuntimePackage): string | undefined {
  return item.display_name && item.display_name !== packageTitle(item)
    ? item.display_name
    : undefined;
}

/** Who asked for a package, in one word or phrase each. */
export function requesterText(actor: RuntimePackageActor): string {
  switch (actor.kind) {
    case 'agent':
      return actor.session_title
        ? t`${agent} in ${ph({ conversation: actor.session_title })}`
        : agent;
    case 'person':
      return t`You`;
    default:
      return t`Shipped with ${agent}`;
  }
}

/** A default someone also asked for: who, after its version. */
export function requestedNote(item: RuntimePackage): string | undefined {
  if (item.origin !== 'default' || !item.requested_by.length) return undefined;
  const person = item.requested_by.some((actor) => actor.kind === 'person');
  const byAgent = item.requested_by.some((actor) => actor.kind === 'agent');
  const version = item.version ?? '';
  if (person && byAgent) return t`${ph({ version })}, also requested by you and ${agent}`;
  if (byAgent) return t`${ph({ version })}, also requested by ${agent}`;
  return t`${ph({ version })}, also requested by you`;
}

/**
 * A package's origin as its status word, so added and removed items stand out. Before
 * its environment is prepared a default is not set up yet; while the environment needs
 * repair, its packages wait for that repair rather than reading as removed.
 */
export function packageStatus(
  item: RuntimePackage,
  environment: RuntimeEcosystemState['state'] = 'ready',
): InfraStatus {
  if (item.state === 'missing' && environment === 'missing')
    return { tone: 'idle', label: t`Not set up yet` };
  if (item.state === 'missing' && environment === 'needs_repair')
    return { tone: 'warning', label: t`Needs repair` };
  if (item.state === 'missing' && environment === 'preparing')
    return { tone: 'running', label: t`Preparing` };
  if (item.state === 'missing') return { tone: 'warning', label: t`Removed` };
  switch (item.origin) {
    case 'default':
      return { tone: 'idle', label: t`Default` };
    case 'agent':
      return { tone: 'success', label: t`Added by ${agent}` };
    case 'person':
      return { tone: 'success', label: t`Added by you` };
    default:
      return { tone: 'idle', label: t`Not recorded` };
  }
}

export function actionWord(action: RuntimePackageHistoryEntry['action']): string {
  switch (action) {
    case 'install':
      return t`Installed`;
    case 'uninstall':
      return t`Removed`;
    case 'restore':
      return t`Restored`;
    case 'update':
      return t`Updated`;
    case 'repair':
      return t`Repaired`;
    default:
      return action;
  }
}

export function failedWord(action: RuntimePackageHistoryEntry['action']): string {
  switch (action) {
    case 'install':
      return t`Install failed`;
    case 'uninstall':
      return t`Removal failed`;
    case 'restore':
      return t`Restore failed`;
    case 'repair':
      return t`Repair failed`;
    default:
      return t`Failed`;
  }
}

/** A running install, removal or restore in words. */
export function operationWord(operation: InfrastructureOperation): string {
  switch (operation.action) {
    case 'install':
      return t`Installing`;
    case 'uninstall':
      return t`Removing`;
    case 'restore':
      return t`Restoring`;
    case 'repair':
      return t`Repairing`;
    default:
      return t`Working`;
  }
}

export function packageKey(ecosystem: string, name: string) {
  return `${ecosystem}:${name}`;
}

/**
 * What removing a package stops, in the interface language. The service names each
 * sentence with a key; an unknown key keeps the service's English sentence.
 */
export function packageImpact(
  impactKey: string | undefined,
  impact: string | undefined,
  name: string,
): string | undefined {
  const text = impactKey ? impactText(impactKey, name) : undefined;
  return text ?? impact;
}

function impactText(key: string, name: string): string | undefined {
  switch (key) {
    case 'runtime_packages.impact.python.pymupdf':
      return t`Reading, rendering, and extracting text from PDF documents will stop working.`;
    case 'runtime_packages.impact.python.pypdf':
      return t`Reading, splitting, and merging PDF documents will stop working.`;
    case 'runtime_packages.impact.python.pdfplumber':
      return t`Extracting tables and structured text from PDF documents will stop working.`;
    case 'runtime_packages.impact.python.reportlab':
      return t`Generating PDF documents from Python will stop working.`;
    case 'runtime_packages.impact.python.python_docx':
      return t`Reading and creating Word (.docx) documents in Python will stop working.`;
    case 'runtime_packages.impact.python.python_pptx':
      return t`Reading and creating PowerPoint (.pptx) presentations in Python will stop working.`;
    case 'runtime_packages.impact.python.openpyxl':
      return t`Reading, editing, and recalculating Excel (.xlsx) spreadsheets will stop working.`;
    case 'runtime_packages.impact.python.odfpy':
      return t`Reading OpenDocument (.odt, .ods, .odp) files will stop working.`;
    case 'runtime_packages.impact.python.pillow':
      return t`Opening, converting, and resizing images in Python will stop working.`;
    case 'runtime_packages.impact.python.numpy':
      return t`Numerical computation and scientific array processing in Python will stop working.`;
    case 'runtime_packages.impact.python.pandas':
      return t`Data tables, CSV/Excel analysis, and dataframe processing in Python will stop working.`;
    case 'runtime_packages.impact.python.matplotlib':
      return t`Generating charts and plots in Python will stop working.`;
    case 'runtime_packages.impact.python.lxml':
      return t`Reading and writing XML-based Office and scientific files will stop working.`;
    case 'runtime_packages.impact.python.defusedxml':
      return t`Safely parsing XML inside Office documents will stop working.`;
    case 'runtime_packages.impact.python.nodejs_wheel_binaries':
      return t`${agent}'s built-in Node.js runtime and npm package manager will stop working.`;
    case 'runtime_packages.impact.python.filelock':
      return t`Safe coordination of ${agent}'s managed Python environment will stop working.`;
    case 'runtime_packages.impact.python.truststore':
      return t`Using your computer's trusted TLS certificates in Python will stop working.`;
    case 'runtime_packages.impact.python.zstandard':
      return t`Decompressing zstd-compressed runtime archives will stop working.`;
    case 'runtime_packages.impact.python.psutil':
      return t`Inspecting system and process health from Python will stop working.`;
    case 'runtime_packages.impact.npm.docx':
      return t`Creating and editing Word (.docx) documents will stop working.`;
    case 'runtime_packages.impact.npm.pptxgenjs':
      return t`Creating PowerPoint (.pptx) presentations will stop working.`;
    case 'runtime_packages.impact.npm.sharp':
      return t`Converting and resizing images in document tools will stop working.`;
    case 'runtime_packages.impact.npm.tsx':
      return t`Running TypeScript document scripts will stop working.`;
    case 'runtime_packages.impact.browser.chromium':
      return t`Opening web pages, reading live websites, and taking browser screenshots will stop working.`;
    case 'runtime_packages.impact.python.default':
      return t`Part of ${agent}'s default Python runtime; removing it may break built-in document tools.`;
    case 'runtime_packages.impact.npm.default':
      return t`Part of ${agent}'s default Node.js document stack; removing it may break document generation.`;
    case 'runtime_packages.impact.required_by':
      return t`Removing ${ph({ name })} may break tools that depend on it.`;
    default:
      return undefined;
  }
}

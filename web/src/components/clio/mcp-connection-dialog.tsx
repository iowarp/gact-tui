import type { McpConfigurationInput, SavedMcpService } from '@clio/core/v3';
import {
  ChevronDownIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  PlugIcon,
  TerminalIcon,
} from 'lucide-react';
import { useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@clio/view-kit/react/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useRepository } from '@/hooks/use-repository';
import { useExtensionsSupported } from '@/hooks/use-session-agent';
import { environmentNameProblem, isEnvironmentComment } from '@/lib/environment-names';
import { AddIcon, RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { connectorStatus } from '@/lib/connector-presentation';
import { formatStructuredError } from './settings-tools-section';
import { cn } from '@clio/view-kit/react/cn';
import { EnvironmentTable } from './environment-table';
import { SettingsSelectField } from '@clio/view-kit/react/select-field';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import { SettingsRow } from './settings-row';
import { identifierInputProps } from '@clio/view-kit/react/identifier-input';
import { tourAnchor } from '@/lib/school/anchors';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { ph, plural, t } from '@lingui/core/macro';

export type McpConnectionKind = 'remote' | 'local';

const AUTHENTICATION = {
  auto: t`Detect when connecting`,
  oauth: t`Sign in with OAuth`,
  none: t`No OAuth (open access or request headers)`,
} as const;
type Authentication = keyof typeof AUTHENTICATION;

const TRANSPORT = { http: t`Streamable HTTP`, sse: t`SSE (legacy)` } as const;
type Transport = keyof typeof TRANSPORT;

const FIELD = 'h-[1.875rem] text-menu';

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, '-')
    .replace(/^-+|-+$/gu, '');

function parseCommandArguments(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) && parsed.every((arg) => typeof arg === 'string')) return parsed;
    } catch {
      // Fall through to plain space-separated parsing.
    }
  }
  const tokens: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  let hasToken = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (quote) {
      if (ch === '\\' && quote === '"' && i + 1 < trimmed.length) {
        current += trimmed[i + 1]!;
        i += 1;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      hasToken = true;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
    } else if (/\s/u.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
    } else if (ch === '\\' && i + 1 < trimmed.length && /\s|['"\\]/u.test(trimmed[i + 1]!)) {
      current += trimmed[i + 1]!;
      i += 1;
      hasToken = true;
    } else {
      current += ch;
      hasToken = true;
    }
  }
  if (quote) throw new Error(t`Close the quote in the arguments`);
  if (hasToken) tokens.push(current);
  return tokens;
}

function formatCommandArguments(argv?: string[]): string {
  if (!argv?.length) return '';
  return argv
    .map((arg) =>
      arg === '' || /[\s"'\\]/u.test(arg) ? `"${arg.replace(/["\\]/gu, '\\$&')}"` : arg,
    )
    .join(' ');
}

const LIKELY_COMMAND_RUNNERS = new Set([
  'python',
  'python3',
  'py',
  'uv',
  'uvx',
  'npx',
  'pnpx',
  'bunx',
  'node',
  'deno',
  'bun',
  'docker',
  'podman',
  'pipx',
  'cargo',
  'go',
  'java',
  'ruby',
  'php',
  'dotnet',
  'cmd',
  'powershell',
  'pwsh',
  'bash',
  'sh',
  'zsh',
  'ssh',
]);

function firstTokenLooksLikeCommand(raw: string): boolean {
  const firstToken = raw.trim().split(/\s+/u)[0]?.replace(/^["']|["']$/gu, '') ?? '';
  if (!firstToken) return false;
  const lower = firstToken.toLowerCase();
  if (LIKELY_COMMAND_RUNNERS.has(lower)) return true;
  if (/^(?:\.{1,2}[\\/]|[\\/]|~[\\/]|[a-z]:[\\/])/iu.test(firstToken)) return true;
  if (/\.(?:exe|cmd|bat|ps1|sh|py|js|mjs|cjs)$/iu.test(lower)) return true;
  return false;
}

function validateMcpUrl(raw: string): {
  valid: boolean;
  looksLikeCommand: boolean;
  message?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, looksLikeCommand: false };
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//iu.test(trimmed);
  if (!hasScheme) {
    const looksLikeCommand = firstTokenLooksLikeCommand(trimmed);
    return {
      valid: false,
      looksLikeCommand,
      message: looksLikeCommand
        ? t`That looks like a command rather than a URL.`
        : t`Enter a full URL starting with http:// or https://.`,
    };
  }
  if (/\s/u.test(trimmed)) {
    return {
      valid: false,
      looksLikeCommand: false,
      message: t`URLs cannot contain spaces.`,
    };
  }
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
      return {
        valid: false,
        looksLikeCommand: false,
        message: t`Use an http:// or https:// address.`,
      };
    }
    return { valid: true, looksLikeCommand: false };
  } catch {
    return {
      valid: false,
      looksLikeCommand: false,
      message: t`Enter a valid MCP server URL.`,
    };
  }
}

function splitCommandLine(raw: string): { command: string; args: string } {
  try {
    const tokens = parseCommandArguments(raw);
    if (tokens.length > 0) {
      return { command: tokens[0]!, args: formatCommandArguments(tokens.slice(1)) };
    }
  } catch {
    // Fall through to simple split when quotes are incomplete.
  }
  const parts = raw.trim().split(/\s+/u);
  return { command: parts[0] ?? '', args: parts.slice(1).join(' ') };
}

function processEnvironment(text: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    if (!raw.trim() || isEnvironmentComment(raw)) continue;
    const split = raw.indexOf('=');
    const name = raw.slice(0, split).trim();
    if (split < 1 || environmentNameProblem(name))
      throw new Error(t`Use valid NAME=value process settings`);
    result[name] = raw.slice(split + 1).trim();
  }
  return result;
}

/**
 * Whether the form says no more than a connector entry can: a Streamable HTTP address
 * with automatic sign-in and no headers, or a command with arguments and no
 * environment. Anything more, or the every-conversation switch, stays a raw MCP connection.
 */
function plainConnector(input: McpConfigurationInput): boolean {
  // "Available in every conversation" is an advanced choice of the raw connection.
  if (input.always_load) return false;
  if (input.transport === 'stdio') return !Object.keys(input.env ?? {}).length;
  return (
    input.transport === 'http' &&
    (input.authentication ?? 'auto') === 'auto' &&
    !Object.keys(input.headers ?? {}).length
  );
}

interface HeaderRow {
  id: number;
  name: string;
  value: string;
  shown: boolean;
}

/**
 * Add an MCP connection: a URL or a command, named, with transport details
 * behind Advanced. Saving checks the connection; a service that needs sign-in
 * continues in the sign-in window.
 */
export function McpConnectionDialog({
  kind: initialKind,
  initial,
  editing,
  connections,
  onClose,
  onSaved,
  onSignIn,
}: {
  kind: McpConnectionKind;
  initial?: { title?: string; url?: string; command?: string; args?: string[] };
  editing?: SavedMcpService;
  connections: SavedMcpService[];
  onClose: () => void;
  onSaved: () => Promise<unknown>;
  onSignIn: (name: string) => void;
}) {
  const repository = useRepository();
  const supported = useExtensionsSupported();
  const inPractice = usePracticeLayer();
  const ids = useId();
  const initialTransportKind: McpConnectionKind = editing
    ? editing.transport === 'stdio'
      ? 'local'
      : 'remote'
    : initialKind;
  const [kind, setKind] = useState<McpConnectionKind>(initialTransportKind);
  const editingSpec = editing?.spec;
  const editingUrl = typeof editingSpec?.url === 'string' ? editingSpec.url : undefined;
  const editingCommand = typeof editingSpec?.command === 'string' ? editingSpec.command : undefined;
  const editingArgs = Array.isArray(editingSpec?.args)
    ? editingSpec.args.filter((item): item is string => typeof item === 'string')
    : undefined;
  const [name, setName] = useState(
    editing?.name ?? initial?.title ?? (inPractice && initialKind === 'remote' ? 'lab-relay' : ''),
  );
  const [url, setUrl] = useState(
    editingUrl ??
      initial?.url ??
      (inPractice && initialKind === 'remote' ? 'https://relay.example.edu/mcp' : ''),
  );
  const [command, setCommand] = useState(editingCommand || initial?.command || '');
  const [args, setArgs] = useState(formatCommandArguments(editingArgs ?? initial?.args));
  const [environment, setEnvironment] = useState('');
  const [everyConversation, setEveryConversation] = useState(Boolean(editing?.always_load));
  const [headers, setHeaders] = useState<HeaderRow[]>([]);
  const [nextHeader, setNextHeader] = useState(1);
  const [auth, setAuth] = useState<Authentication>('auto');
  const [transport, setTransport] = useState<'http' | 'sse'>(
    editing?.transport === 'sse' || initial?.url?.endsWith('/sse') ? 'sse' : 'http',
  );
  const [advanced, setAdvanced] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remote = kind === 'remote';
  const urlCheck = remote ? validateMcpUrl(url) : { valid: true, looksLikeCommand: false };
  const canConfirm =
    !busy &&
    supported === true &&
    Boolean(editing || name.trim()) &&
    (remote ? urlCheck.valid : Boolean(command.trim()));

  const switchUrlToCommand = () => {
    const split = splitCommandLine(url);
    if (split.command) {
      setCommand(split.command);
      setArgs(split.args);
    }
    setUrl('');
    setKind('local');
    setError('');
  };

  const updateHeader = (id: number, change: Partial<HeaderRow>) =>
    setHeaders((rows) => rows.map((row) => (row.id === id ? { ...row, ...change } : row)));
  const addHeader = () => {
    setHeaders((rows) => [...rows, { id: nextHeader, name: '', value: '', shown: false }]);
    setNextHeader((id) => id + 1);
  };

  async function save() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (supported !== true)
        throw new Error(t`Update the connected agent service to use this extension setup`);
      const rawKey = editing ? editing.name : slug(name);
      const key = editing
        ? editing.name
        : rawKey && !/^[a-z]/u.test(rawKey)
          ? `mcp-${rawKey}`
          : rawKey;
      if (!key) throw new Error(t`Include a letter or number in the connection name`);
      if (!editing && connections.some((row) => row.name === key))
        throw new Error(t`That connection name already exists. Choose another name.`);
      let input: McpConfigurationInput;
      if (remote) {
        if (!url.trim()) throw new Error(t`Enter the MCP server URL`);
        const checkedUrl = validateMcpUrl(url);
        if (!checkedUrl.valid) {
          throw new Error(checkedUrl.message ?? t`Enter a valid MCP server URL.`);
        }
        const parsedHeaders: Record<string, string> = {};
        for (const row of headers) {
          if (!row.name.trim() && !row.value.trim()) continue;
          if (!row.name.trim()) throw new Error(t`Name every request header`);
          parsedHeaders[row.name.trim()] = row.value.trim();
        }
        input = {
          transport,
          url: url.trim(),
          name,
          authentication: auth,
          headers: parsedHeaders,
          always_load: everyConversation,
          connection_only: !everyConversation,
        };
      } else {
        if (!command.trim()) throw new Error(t`Enter the command that starts the server`);
        const split = /\s/u.test(command.trim())
          ? splitCommandLine(command)
          : { command: command.trim(), args: '' };
        const combinedArgs = [split.args, args.trim()].filter(Boolean).join(' ');
        const argv = parseCommandArguments(combinedArgs);
        const env = processEnvironment(environment);
        input = {
          transport: 'stdio',
          command: split.command,
          args: argv,
          env,
          name,
          always_load: everyConversation,
          connection_only: !everyConversation,
        };
      }
      // Only an address or a command: it becomes a connector with no logo (CN1, AQ11),
      // enabled once created; a conversation adds it from its plugins (CN10).
      if (!editing && plainConnector(input)) {
        const created = await repository.createConnector(
          input.transport === 'stdio'
            ? { command: input.command, args: input.args, name }
            : { url: input.url, name },
        );
        void onSaved();
        onClose();
        if (
          created.state.status === 'needs' &&
          created.needs.some((need) => need.kind === 'sign-in')
        )
          onSignIn(created.id);
        else if (created.state.status === 'unreachable')
          toast.error(t`Saved ${ph({ name: created.name })}, but it couldn’t start`, {
            description:
              formatStructuredError(created.state.error, created.state.reason ?? undefined)?.text ||
              connectorStatus(created).detail ||
              t`Check its settings in its details.`,
          });
        else if (created.state.status === 'starting')
          toast.success(t`Added ${ph({ name: created.name })}`, {
            description: t`Checking its server in the background…`,
          });
        else
          toast.success(t`Added ${ph({ name: created.name })}`, {
            description: connectorStatus(created).detail,
          });
        return;
      }
      const result = await repository.configureMcpServer(key, input);
      void onSaved();
      onClose();
      if (result.status === 'auth_required' || (remote && auth === 'oauth')) onSignIn(key);
      else if (result.status === 'ready')
        toast.success(t`Connected ${name}`, {
          description: plural(result.tools_count, {
            one: '# tool available. Compose a plugin to add it to an agent.',
            other: '# tools available. Compose a plugin to add it to an agent.',
          }),
        });
      else
        toast.warning(t`Saved ${name}, but it couldn’t connect`, {
          description:
            remote && /connect|refused|unreachable|timed? ?out/iu.test(result.error ?? '')
              ? t`Nothing answered at ${url.trim()}. Check the address in its details.`
              : t`Check its settings in its details.`,
        });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t`Could not add the connection`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <DialogFrame
      confirm={{
        label: editing ? (busy ? t`Saving…` : t`Save`) : busy ? t`Adding…` : t`Add`,
        onConfirm: () => void save(),
        disabled: !canConfirm,
      }}
      contentProps={tourAnchor('remote-add')}
      icon={<PlugIcon />}
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
      open
      title={editing ? t`Edit MCP server` : t`Add by URL or command`}
    >
      <div
        className="-mx-[18px] -mt-3 max-h-[min(62dvh,34rem)] overflow-y-auto px-[18px] pt-1"
        data-hint={
          supported === false
            ? t`Update the connected agent service to add MCP connections`
            : undefined
        }
      >
        <div className="mb-3">
          <SegmentedControl
            label={t`Connection type`}
            onValueChange={(value) => {
              setKind(value);
              setError('');
            }}
            options={[
              { value: 'remote', label: 'URL', icon: <GlobeIcon aria-hidden="true" /> },
              { value: 'local', label: t`Command`, icon: <TerminalIcon aria-hidden="true" /> },
            ]}
            value={kind}
          />
        </div>
        <SettingsRow fullWidth htmlFor={`${ids}-name`} stacked title={t`Name`}>
          <Input
            autoComplete="off"
            className={cn(FIELD, 'w-full font-mono')}
            data-initial-focus={!editing || undefined}
            disabled={Boolean(editing)}
            id={`${ids}-name`}
            onChange={(event) => setName(event.target.value)}
            // i18n-ignore: example MCP server name
            placeholder="my-mcp-server"
            spellCheck={false}
            value={name}
          />
        </SettingsRow>
        {remote ? (
          <>
            <SettingsRow
              description={t`The address your MCP server publishes. Sign-in opens in your browser when the service asks for it.`}
              fullWidth
              htmlFor={`${ids}-url`}
              stacked
              title={t`MCP server URL`}
            >
              <Input
                aria-invalid={Boolean(url.trim() && !urlCheck.valid)}
                autoComplete="off"
                className={cn(FIELD, 'w-full font-mono')}
                id={`${ids}-url`}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setError('');
                }}
                // i18n-ignore: an example value in the field's own syntax, not words
                placeholder="https://your-server.example/mcp"
                spellCheck={false}
                type="url"
                value={url}
              />
            </SettingsRow>
            {url.trim() && !urlCheck.valid ? (
              <div
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs text-foreground"
                role="status"
              >
                <span className="min-w-0 [overflow-wrap:anywhere]">{urlCheck.message}</span>
                {urlCheck.looksLikeCommand ? (
                  <Button
                    className="h-7 shrink-0 px-2.5 text-xs"
                    onClick={switchUrlToCommand}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t`Switch to Command`}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <>
            <SettingsRow
              description={t`Program to run on the connected agent host. Pasting a full command splits arguments into Arguments automatically.`}
              htmlFor={`${ids}-command`}
              title={t`Command`}
            >
              <Input
                autoComplete="off"
                className={cn(FIELD, 'font-mono')}
                id={`${ids}-command`}
                onBlur={() => {
                  if (!/\s/u.test(command.trim())) return;
                  const split = splitCommandLine(command);
                  if (!split.command || !split.args) return;
                  setCommand(split.command);
                  setArgs((current) =>
                    current.trim() ? `${split.args} ${current.trim()}` : split.args,
                  );
                }}
                onChange={(event) => setCommand(event.target.value)}
                // i18n-ignore: example command executable
                placeholder="npx"
                spellCheck={false}
                value={command}
              />
            </SettingsRow>
            <SettingsRow
              description={t`Space-separated arguments passed to the command. Use quotes for values with spaces.`}
              htmlFor={`${ids}-args`}
              title={t`Arguments`}
            >
              <Textarea
                {...identifierInputProps}
                className="min-h-[1.875rem] py-1 font-mono text-menu"
                id={`${ids}-args`}
                onChange={(event) => setArgs(event.target.value)}
                // i18n-ignore: example command arguments
                placeholder="mcp-server-time"
                rows={1}
                spellCheck={false}
                value={args}
              />
            </SettingsRow>
          </>
        )}
        <button
          aria-controls={`${ids}-advanced`}
          aria-expanded={advanced}
          className="mt-3 mb-1 flex h-7 items-center gap-1 rounded-sm text-label text-muted-foreground outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => setAdvanced((open) => !open)}
          type="button"
        >
          {t`Advanced`}
          <ChevronDownIcon
            aria-hidden="true"
            className={cn('size-3.5 motion-safe:transition-transform', advanced && 'rotate-180')}
          />
        </button>
        {advanced ? (
          <div id={`${ids}-advanced`}>
            {remote ? (
              <>
                <SettingsRow htmlFor={`${ids}-auth`} title={t`Authentication`}>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <SettingsSelectField
                        aria-label={t`Authentication: ${AUTHENTICATION[auth]}`}
                        id={`${ids}-auth`}
                        value={AUTHENTICATION[auth]}
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="min-w-[var(--radix-dropdown-menu-trigger-width)]"
                    >
                      <DropdownMenuRadioGroup
                        onValueChange={(value) => setAuth(value as Authentication)}
                        value={auth}
                      >
                        {(Object.keys(AUTHENTICATION) as Authentication[]).map((value) => (
                          <DropdownMenuRadioItem key={value} value={value}>
                            {AUTHENTICATION[value]}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SettingsRow>
                {/* Spec Transport (settings.html connection): a 150px select, so the
                    two long names never push past a 340px frame. */}
                <SettingsRow htmlFor={`${ids}-transport`} title={t`Transport`}>
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <SettingsSelectField
                        aria-label={t`Transport: ${TRANSPORT[transport]}`}
                        className="w-[150px] max-w-full flex-none"
                        id={`${ids}-transport`}
                        value={TRANSPORT[transport]}
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent
                      align="end"
                      className="min-w-[var(--radix-dropdown-menu-trigger-width)]"
                    >
                      <DropdownMenuRadioGroup
                        onValueChange={(value) => setTransport(value as Transport)}
                        value={transport}
                      >
                        {(Object.keys(TRANSPORT) as Transport[]).map((value) => (
                          <DropdownMenuRadioItem key={value} value={value}>
                            {TRANSPORT[value]}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </SettingsRow>
                <HeaderRows
                  onAdd={addHeader}
                  onChange={updateHeader}
                  onRemove={(id) => setHeaders((rows) => rows.filter((row) => row.id !== id))}
                  rows={headers}
                />
              </>
            ) : (
              <div className="grid gap-2 border-b border-border/70 py-2">
                <h3 className="text-ui">{t`Environment variables`}</h3>
                <EnvironmentTable
                  id="mcp-process-settings"
                  onChange={setEnvironment}
                  value={environment}
                />
              </div>
            )}
            <SettingsRow
              description={t`Otherwise, include this connection in a plugin and add it to selected agents.`}
              htmlFor={`${ids}-every`}
              inlineControl
              title={t`Available in every conversation`}
            >
              <Switch
                checked={everyConversation}
                id={`${ids}-every`}
                onCheckedChange={setEveryConversation}
              />
            </SettingsRow>
          </div>
        ) : null}
        {error ? (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    </DialogFrame>
  );
}

function HeaderRows({
  rows,
  onAdd,
  onChange,
  onRemove,
}: {
  rows: HeaderRow[];
  onAdd: () => void;
  onChange: (id: number, change: Partial<HeaderRow>) => void;
  onRemove: (id: number) => void;
}) {
  return (
    <SettingsRow
      description={t`Header values are saved privately on the agent host and hidden after saving.`}
      title={t`Request headers`}
    >
      <div className="grid w-0 min-w-full gap-1.5">
        {rows.map((row, index) => (
          <div className="flex min-w-0 items-center gap-1.5" key={row.id}>
            <Input
              aria-label={t`Header ${ph({ number: index + 1 })} name`}
              autoComplete="off"
              className={cn(FIELD, 'w-[48%] min-w-0 px-2 font-mono')}
              onChange={(event) => onChange(row.id, { name: event.target.value })}
              // i18n-ignore: an HTTP header name
              placeholder="Authorization"
              spellCheck={false}
              value={row.name}
            />
            <div className="relative min-w-0 flex-1">
              <Input
                aria-label={t`Header ${ph({ number: index + 1 })} value`}
                autoComplete="new-password"
                className={cn(FIELD, 'pr-8 font-mono')}
                onChange={(event) => onChange(row.id, { value: event.target.value })}
                spellCheck={false}
                type={row.shown ? 'text' : 'password'}
                value={row.value}
              />
              <IconButton
                aria-pressed={row.shown}
                className="absolute top-1/2 right-0.5 -translate-y-1/2"
                icon={row.shown ? <EyeOffIcon /> : <EyeIcon />}
                label={
                  row.shown
                    ? t`Hide header ${ph({ number: index + 1 })} value`
                    : t`Show header ${ph({ number: index + 1 })} value`
                }
                onClick={() => onChange(row.id, { shown: !row.shown })}
                size="sm"
              />
            </div>
            <IconButton
              icon={<RemoveIcon />}
              label={t`Remove header ${ph({ number: index + 1 })}`}
              onClick={() => onRemove(row.id)}
              size="sm"
            />
          </div>
        ))}
        <Button
          className="h-7 w-fit gap-1 px-1.5 text-meta text-muted-foreground"
          onClick={onAdd}
          size="sm"
          type="button"
          variant="ghost"
        >
          <AddIcon aria-hidden="true" /> {t`Add header`}
        </Button>
      </div>
    </SettingsRow>
  );
}

import type { SftpCredentials } from '@clio/core/v3';
import { SftpAuthenticationFields } from './sftp-authentication-fields';
import { ChevronDownIcon, FileKey2Icon, PlugIcon, TerminalSquareIcon } from 'lucide-react';
import { RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { Field, FieldLabel } from '@clio/view-kit/react/field';
import { Input } from '@clio/view-kit/react/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { Textarea } from '@/components/ui/textarea';
import { vocab } from '@/lib/brand-vocabulary';
import { createSavedSshHost, profileSshHosts, type SshHost } from '@/lib/ssh-hosts';
import { useDesktopHost } from '@/providers/desktop-host-context';
import type { SshConnectionTest, SshTransportStatus } from '@/tauri/ssh-infrastructure-transport';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { DeployFailure } from './deploy-progress';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ShortcutKeys } from './primitives/key-chip';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { SshAuthentication } from './managed-service-target';
import type { SshRouteStep } from './ssh-connection-route';
import {
  SshJumpAddressField,
  SshJumpHostList,
  SshJumpHostSelect,
  TYPE_SSH_ADDRESS,
} from './ssh-jump-host-list';
import { uniqueProfileName } from './ssh-route-utils';
import { identifierInputProps } from '@clio/view-kit/react/identifier-input';
import { t, ph } from '@lingui/core/macro';

/**
 * The one SSH computer configuration dialog. The route's destination and
 * every jump host open this same form; only where the saved computer lands
 * (`step`) differs, so every step is configured the same way.
 */
export function SshHostDialog({
  defaultIdentityFile,
  initial,
  onOpenChange,
  onSaved,
  open,
  options,
  step,
  via,
  fileConnection,
  routeConnection,
}: {
  /**
   * The key a brand-new computer starts with: the previous hop's, since
   * cluster nodes share the login node's home directory. Shown and changeable.
   */
  defaultIdentityFile?: string;
  /** Prefill: the computer being configured, or undefined to add a new one. */
  initial?: SshHost;
  onOpenChange: (open: boolean) => void;
  onSaved: (host: SshHost) => void;
  open: boolean;
  options: SshHost[];
  step: SshRouteStep;
  /**
   * Opened from a row of the route editor: the hops before that row. The
   * row's position is its route, so the dialog tests through these and shows
   * them read-only instead of offering a second route field.
   */
  via?: readonly string[];
  fileConnection?: {
    hostLabel: string;
    test: (host: SshHost, credentials: SftpCredentials) => Promise<void>;
    save: (host: SshHost, credentials: SftpCredentials) => Promise<void>;
  };
  /** Save a nonsecret route on the connected CLIO; its consumer performs the connection. */
  routeConnection?: {
    hostLabel: string;
    save: (host: SshHost) => Promise<SshHost>;
  };
}) {
  // Initialized once per open: the picker remounts this dialog (a new `key`)
  // every time it opens, so the form always starts from `initial`.
  const [host, setHost] = useState(initial?.host ?? initial?.profile ?? '');
  const [user, setUser] = useState(initial?.user ?? '');
  const [label, setLabel] = useState(initial?.label ?? '');
  const [port, setPort] = useState(String(initial?.port ?? 22));
  const [identityFile, setIdentityFile] = useState(
    initial ? (initial.identityFile ?? '') : (defaultIdentityFile ?? ''),
  );
  const [privateKey, setPrivateKey] = useState('');
  const [fileCredentials, setFileCredentials] = useState<SftpCredentials>({});
  const [installRoot, setInstallRoot] = useState(initial?.installRoot ?? '');
  const [jumpHosts, setJumpHosts] = useState<string[]>(initial?.jumpHosts ?? []);
  const [platform, setPlatform] = useState<'auto' | 'linux' | 'windows'>(
    initial?.platform ?? 'auto',
  );
  const desktopHost = useDesktopHost();
  const [authError, setAuthError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testStatus, setTestStatus] = useState<SshTransportStatus>();
  const [testSucceeded, setTestSucceeded] = useState(false);
  const [testLog, setTestLog] = useState<string>();
  const activeTest = useRef<SshConnectionTest | undefined>(undefined);
  // A pasted key is stored under a name of its own for this dialog, so a key that is only
  // tested never replaces the one a saved computer uses.
  const keyName = useRef(crypto.randomUUID());
  const storedKey = useRef<string | undefined>(undefined);
  const [typingJump, setTypingJump] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const isJump = !step.isDestination;
  // Only a computer CLIO saved is edited in place. Configuring an imported
  // OpenSSH host saves a new CLIO computer under a name that cannot collide
  // with (and so override) any existing alias.
  const editingProfile = initial?.managed ? initial.profile : undefined;
  const takenNames = options.flatMap((option) => (option.profile ? [option.profile] : []));
  // A computer is never offered as a jump on its own route.
  const jumpOptions = options.filter((option) => option.id !== initial?.id);

  const buildDraft = (): SshHost => ({
    ...createSavedSshHost({ host, identityFile, label, installRoot, port: Number(port), user }),
    // A jump host keeps its own route; the dialog only hides it for jump steps.
    jumpHosts,
    platform,
  });

  const prepareDraft = async (): Promise<SshHost> => {
    let candidate = buildDraft();
    if (privateKey.trim()) {
      const storedPath = await desktopHost.storeSshIdentity(
        `${candidate.id}:${keyName.current}`,
        privateKey,
      );
      storedKey.current = storedPath;
      candidate = { ...candidate, identityFile: storedPath };
    }
    return candidate;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // A portalled host editor must not submit its enclosing attachment form.
    event.stopPropagation();
    setSaving(true);
    setAuthError(undefined);
    try {
      const candidate = await prepareDraft();
      if (routeConnection) {
        onSaved(await routeConnection.save(candidate));
        return;
      }
      if (fileConnection) {
        await fileConnection.save(candidate, fileCredentials);
        onSaved(candidate);
        return;
      }
      const profile = await desktopHost.saveSshProfile({
        name:
          editingProfile ?? uniqueProfileName(candidate.label, candidate.host ?? '', takenNames),
        label: candidate.label,
        hostname: candidate.host ?? '',
        user: candidate.user ?? '',
        port: candidate.port,
        identity_file: candidate.identityFile ?? '',
        jump_hosts: candidate.jumpHosts ?? [],
        platform,
        install_root: candidate.installRoot ?? '',
        managed_identity: Boolean(privateKey.trim()),
        replace_existing: Boolean(editingProfile),
      });
      setPrivateKey('');
      onSaved({
        ...profileSshHosts([profile])[0],
        label: candidate.label,
        installRoot: candidate.installRoot,
      });
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(false);
    }
  };

  const changeOpen = (nextOpen: boolean) => {
    if (!nextOpen && activeTest.current) {
      void desktopHost.closeSshConnectionTest(activeTest.current);
      activeTest.current = undefined;
      setTesting(false);
    }
    onOpenChange(nextOpen);
  };

  const testConnection = async () => {
    setTesting(true);
    setAuthError(undefined);
    setTestLog(undefined);
    setTestSucceeded(false);
    try {
      const candidate = await prepareDraft();
      if (fileConnection) {
        await fileConnection.test(candidate, fileCredentials);
        setTestSucceeded(true);
        return;
      }
      const test = await desktopHost.openSshConnectionTest({
        profile: candidate.profile ?? '',
        host: candidate.host ?? '',
        user: candidate.user ?? '',
        port: candidate.port,
        // From the route editor, the row's position is its route.
        jump_hosts: via ? [...via] : (candidate.jumpHosts ?? []),
        identity_file: candidate.identityFile ?? '',
        platform,
      });
      activeTest.current = test;
      let status = test.status;
      setTestStatus(status);
      for (let attempt = 0; status.state !== 'connected' && attempt < 1_200; attempt += 1) {
        if (activeTest.current?.targetId !== test.targetId) return;
        if (status.state === 'disconnected') {
          // OpenSSH's own reason, with its cleaned log for Details.
          setTestLog(status.output);
          throw new Error(status.failure || 'OpenSSH disconnected before login.');
        }
        await new Promise((resolve) => window.setTimeout(resolve, 250));
        status = await desktopHost.sshTransportStatus(status.session_id);
        activeTest.current = { ...test, status };
        setTestStatus(status);
      }
      if (status.state !== 'connected') throw new Error('SSH connection test timed out.');
      setTestSucceeded(true);
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : String(error));
    } finally {
      if (activeTest.current) {
        await desktopHost.closeSshConnectionTest(activeTest.current).catch(() => undefined);
        activeTest.current = undefined;
      }
      setTesting(false);
    }
  };

  useEffect(
    () => () => {
      if (activeTest.current) void desktopHost.closeSshConnectionTest(activeTest.current);
    },
    [desktopHost],
  );

  useEffect(() => {
    if (!open) return;
    return () => {
      // Closed: the system credential store keeps the key only if a saved computer uses it.
      const stored = storedKey.current;
      storedKey.current = undefined;
      keyName.current = crypto.randomUUID();
      if (!stored) return;
      void desktopHost.forgetUnusedSshIdentity(stored).catch((error: unknown) => {
        console.warn('The unused SSH key could not be removed', error);
      });
    };
  }, [desktopHost, open]);

  const canTest = !routeConnection && Boolean(host.trim()) && !saving && !testing;
  const testRef = useRef(testConnection);
  useEffect(() => {
    testRef.current = testConnection;
  });
  useEffect(() => {
    // Ctrl+Shift+Enter (⇧⌘↩) tests, as the spec's SSH host dialog; Ctrl+Enter saves.
    if (!open || !canTest) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      void testRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, canTest]);

  const chooseIdentityFile = async () => {
    const { open: openDialog } = await import('@tauri-apps/plugin-dialog');
    const selected = await openDialog({
      directory: false,
      multiple: false,
      title: t`Choose an SSH private key`,
    });
    if (typeof selected === 'string') {
      setIdentityFile(selected);
      setPrivateKey('');
    }
  };

  return (
    <DialogFrame
      open={open}
      onOpenChange={changeOpen}
      icon={<TerminalSquareIcon />}
      title={dialogTitle(step, initial)}
      srDescription={t`Address, account, route, and key for one SSH computer.`}
      // The spec's dialog rule: 36% of the window, 340 to 640 px.
      className="w-[clamp(340px,36vw,640px)] overflow-y-auto"
      growDown
      confirm={{
        label: saving ? t`Saving…` : t`Save host`,
        disabled: !host.trim() || saving,
        // Submits the form, so its own validation and save path stay the one path.
        onConfirm: () => formRef.current?.requestSubmit(),
      }}
      footerStart={
        routeConnection ? undefined : (
          <Button
            aria-label={testing ? t`Testing connection…` : t`Test connection`}
            className="gap-[7px] text-foreground"
            disabled={!canTest}
            onClick={() => void testConnection()}
            type="button"
            variant="outline"
          >
            <PlugIcon aria-hidden="true" />
            {testing ? t`Testing…` : t({ message: 'Test', context: 'verb: test the connection' })}
            <span
              aria-hidden="true"
              className="inline-flex @max-[28.5rem]:hidden max-[599px]:hidden"
            >
              <ShortcutKeys
                className="border-muted-foreground/45 text-muted-foreground"
                keys={['Ctrl+Shift+Enter']}
                variant="inline"
              />
            </span>
          </Button>
        )
      }
    >
      {/*
          The form covers only the host's own saved fields. SshAuthentication
          and the footer render as its SIBLINGS, not descendants: a <form>
          nested inside another <form> is invalid HTML, and the resulting
          nested DOM nodes let a native `submit` from the OpenSSH prompt (a
          form of its own) bubble into this one and silently save/close the
          host dialog as a side effect of answering a password prompt
          (#1437). The footer's Save host submits this form through its ref
          instead of physical nesting.
        */}
      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 pb-1">
        <form
          className="grid grid-cols-[minmax(0,1fr)] gap-4"
          id="ssh-host-form"
          onSubmit={submit}
          ref={formRef}
        >
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
            <Field>
              <FieldLabel htmlFor="ssh-host-address">{t`Address`}</FieldLabel>
              <Input
                autoComplete="off"
                data-initial-focus=""
                id="ssh-host-address"
                onChange={(event) => setHost(event.target.value)}
                placeholder={t`10.0.0.102 or login.example.edu`}
                required
                value={host}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="ssh-host-port">{t`Port`}</FieldLabel>
              <Input
                id="ssh-host-port"
                max={65_535}
                min={1}
                onChange={(event) => setPort(event.target.value)}
                required
                type="number"
                value={port}
              />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="ssh-host-user">{t`Username`}</FieldLabel>
              <Input
                autoComplete="username"
                id="ssh-host-user"
                onChange={(event) => setUser(event.target.value)}
                // i18n-ignore: an example value in the field's own syntax, not words
                placeholder="alice"
                value={user}
              />
            </Field>
            <Field>
              <div className="flex items-baseline gap-1.5">
                <FieldLabel htmlFor="ssh-host-label">{t`Name`}</FieldLabel>
                <span className="text-meta text-muted-foreground">{t`optional`}</span>
              </div>
              <Input
                autoComplete="off"
                id="ssh-host-label"
                onChange={(event) => setLabel(event.target.value)}
                placeholder={t`Utah cluster`}
                value={label}
              />
            </Field>
          </div>

          {via ? (
            via.length ? (
              <p className="text-sm text-muted-foreground" role="note">
                {t`Reached via ${ph({ route: via.join(' → ') })}`}
              </p>
            ) : null
          ) : isJump ? null : (
            <Field>
              <FieldLabel>{t`Connection route`}</FieldLabel>
              <div className="mt-2 grid gap-2">
                <SshJumpHostList onChange={setJumpHosts} options={jumpOptions} value={jumpHosts} />
                {typingJump ? (
                  <SshJumpAddressField
                    onCancel={() => setTypingJump(false)}
                    onSubmit={(jump) => {
                      setTypingJump(false);
                      setJumpHosts((current) => [...current, jump]);
                    }}
                  />
                ) : (
                  <SshJumpHostSelect
                    key={jumpHosts.length}
                    onChange={(jump) => {
                      if (jump === TYPE_SSH_ADDRESS) setTypingJump(true);
                      else setJumpHosts((current) => [...current, jump]);
                    }}
                    onCreate={false}
                    onTypeAddress
                    options={jumpOptions}
                    value=""
                  />
                )}
              </div>
            </Field>
          )}

          {routeConnection ? (
            <Field>
              <FieldLabel htmlFor="ssh-host-identity-path">
                {t`Key file on ${ph({ hostLabel: routeConnection.hostLabel })}`}
              </FieldLabel>
              <Input
                id="ssh-host-identity-path"
                value={identityFile}
                onChange={(event) => setIdentityFile(event.target.value)}
                placeholder={t`Use the SSH agent or OpenSSH configuration`}
              />
            </Field>
          ) : fileConnection ? (
            <SftpAuthenticationFields
              hostLabel={fileConnection.hostLabel}
              value={fileCredentials}
              onChange={setFileCredentials}
            />
          ) : (
            <Field>
              <FieldLabel className="flex items-center gap-1.5">
                {t`Authentication`}
                <InfoTip label={t`About authentication`}>
                  {t`Passwords, Duo, security keys, and Kerberos are asked for by OpenSSH when you connect and never saved. A key is optional.`}
                </InfoTip>
              </FieldLabel>
              <Field className="mt-2">
                <FieldLabel htmlFor="ssh-host-private-key">{t`Paste a private key`}</FieldLabel>
                <Textarea
                  {...identifierInputProps}
                  autoComplete="off"
                  className="min-h-28 font-mono text-xs"
                  id="ssh-host-private-key"
                  onChange={(event) => {
                    setPrivateKey(event.target.value);
                    if (event.target.value) setIdentityFile('');
                  }}
                  // i18n-ignore: key file format marker
                  placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"
                  spellCheck={false}
                  value={privateKey}
                />
              </Field>
              <div className="mt-3 flex items-center gap-3">
                <Button onClick={chooseIdentityFile} size="sm" type="button" variant="outline">
                  <FileKey2Icon aria-hidden="true" /> {t`Choose key file`}
                </Button>
                <NamedTooltip
                  align="start"
                  label={
                    identityFile
                      ? identityFile.startsWith('clio-keyring:')
                        ? t`Stored in your system credential store`
                        : identityFile
                      : t`Or use your SSH agent / OpenSSH configuration`
                  }
                >
                  <span className="min-w-0 truncate text-xs text-muted-foreground">
                    {identityFile
                      ? identityFile.startsWith('clio-keyring:')
                        ? t`Stored in your system credential store`
                        : identityFile
                      : t`Or use your SSH agent / OpenSSH configuration`}
                  </span>
                </NamedTooltip>
                {identityFile ? (
                  <NamedTooltip label={t`Use the SSH agent or OpenSSH configuration instead`}>
                    <Button
                      aria-label={t`Use the SSH agent or OpenSSH configuration instead`}
                      onClick={() => setIdentityFile('')}
                      size="icon-sm"
                      type="button"
                      variant="ghost"
                    >
                      <RemoveIcon aria-hidden="true" />
                    </Button>
                  </NamedTooltip>
                ) : null}
              </div>
            </Field>
          )}

          <Collapsible className="border-t pt-3">
            <CollapsibleTrigger asChild>
              <Button
                className="group w-fit px-0 text-muted-foreground hover:text-foreground"
                type="button"
                variant="link"
              >
                {t`Advanced host settings`}
                <ChevronDownIcon
                  aria-hidden="true"
                  className="transition-transform group-data-[state=open]:rotate-180"
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Field className="mt-3">
                <FieldLabel htmlFor="ssh-host-platform">{t`Remote platform`}</FieldLabel>
                <Select
                  onValueChange={(next) => setPlatform(next as typeof platform)}
                  value={platform}
                >
                  <SelectTrigger id="ssh-host-platform">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">{t`Detect automatically`}</SelectItem>
                    <SelectItem value="linux">{t`Linux / macOS shell`}</SelectItem>
                    <SelectItem value="windows">{t`Windows PowerShell`}</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field className="mt-3">
                <FieldLabel htmlFor="ssh-host-install-root">
                  {t`${ph({ agent: vocab.agent })} install and runtime location`}
                </FieldLabel>
                <Input
                  autoComplete="off"
                  id="ssh-host-install-root"
                  onChange={(event) => setInstallRoot(event.target.value)}
                  // i18n-ignore: an example value in the field's own syntax, not words
                  placeholder="$HOME/.local/share/clio"
                  value={installRoot}
                />
              </Field>
            </CollapsibleContent>
          </Collapsible>

          {authError ? (
            <DeployFailure
              details={testLog}
              reason={authError}
              title={routeConnection ? t`SSH host could not be saved` : t`SSH connection failed`}
            />
          ) : null}
        </form>

        {/*
            Rendered outside the <form> above on purpose (see the comment at
            the top of this dialog): SshAuthentication is its own <form> for
            answering one OpenSSH prompt, and must never be a descendant of
            the host-config form.
          */}
        {testStatus?.prompt && !testSucceeded && testStatus.state !== 'connected' ? (
          <SshAuthentication prompt={testStatus.prompt} sessionId={testStatus.session_id} />
        ) : null}

        {testSucceeded ? (
          <p className="flex min-w-0 items-center gap-1.5 text-menu" role="status">
            <StatusIndicator label={t`Connection succeeded`} tone="success" />
            <span className="min-w-0 truncate text-foreground">
              {via?.length
                ? t`Reached ${ph({ host: host.trim() })} via ${ph({ route: via.join(', ') })}.`
                : t`Reached ${ph({ host: host.trim() })}.`}
            </span>
          </p>
        ) : null}
      </div>
    </DialogFrame>
  );
}

function dialogTitle(step: SshRouteStep, initial?: SshHost): string {
  if (initial?.profile) return t`Configure ${ph({ label: initial.label })}`;
  if (step.isDestination) return initial ? t`Configure the destination` : t`Add an SSH host`;
  return initial ? t`Configure hop ${ph({ hop: step.index + 1 })}` : t`Add a jump host`;
}

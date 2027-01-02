import {
  type PluginNpm,
  type CardCapability,
  type CardPartKind,
  type CardPoint,
  type CardPower,
  type CardSubject,
  type PluginBehaviorLine,
  type PluginCard,
  type PluginCardDifference,
  type PluginCardLine,
  type PluginSignInLine,
  type PluginViewLine,
  type ViewContainment,
} from '@clio/core/v3';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from './brand-vocabulary';
import { formatList, formatLocale, formatNumber } from '@clio/view-kit/react/locale-format';

/**
 * What a plugin's card says, in words. The service sends typed lines; this writes the rows a
 * person judges. A row is a heading ("Can see") and what it holds, each a phrase of its own,
 * so nothing is glued together from halves.
 *
 * People read "behavior", "plugin", "tool" and "connection" here and never the names the code
 * has for them (`scripts/check_plugin_words.mjs`).
 */

const { agent } = vocab;

type Line<Kind extends PluginCardLine['kind']> = Extract<PluginCardLine, { kind: Kind }>;

export type CardRowId =
  | 'access'
  | 'project'
  | 'sees'
  | 'changes'
  | 'does'
  | 'stops'
  | 'asks'
  | 'online'
  | 'sign_ins'
  | 'runs'
  | 'replaces'
  | 'starts'
  | 'hands_work'
  | 'installs'
  | 'downloads'
  | 'requires'
  | 'brings'
  | 'uses'
  | 'views'
  | 'adds'
  | 'behaviors'
  | 'other';

export interface CardRow {
  id: CardRowId;
  heading: string;
  phrases: string[];
}

/** In this order: what runs with more than the card can hold leads. */
const HEADINGS: Record<CardRowId, string> = {
  access: t`Your own access`,
  project: t`Comes with`,
  sees: t`Can see`,
  changes: t`Can change`,
  does: t`Can also`,
  stops: t`Can stop`,
  asks: t`Can ask you about`,
  online: t`Connects to`,
  sign_ins: t`Uses`,
  runs: t`Runs without asking`,
  replaces: t`Replaces`,
  starts: t`Starts`,
  hands_work: t`Hands work to`,
  installs: t`Installs`,
  downloads: t`Downloads`,
  requires: t`Needs`,
  brings: t`Contains`,
  uses: t`Works with ${agent} to`,
  views: t`Shows you`,
  adds: t`Adds`,
  behaviors: t({ message: 'Behaviors', comment: 'Heading: what a plugin does by itself' }),
  other: t`Not shown here`,
};
const ORDER = Object.keys(HEADINGS) as CardRowId[];

/** `word` in the person's language; a word newer than this app is named as it was sent. */
function said<Word extends string>(known: Record<Word, string>, word: string): string {
  return Object.hasOwn(known, word)
    ? known[word as Word]
    : t`something this version of the app cannot name (${word})`;
}

const SUBJECTS: Record<CardSubject, string> = {
  message: t`your messages`,
  reply: t`the agent’s replies`,
  tool_call: t`what the agent asks its tools to do`,
  tool_result: t`what its tools return`,
  instructions: t`the agent’s instructions`,
  tools: t`which tools the agent has`,
  model_request: t`what is sent to the model`,
  model: t`which model answers`,
  context: t`what the agent reads beside the conversation`,
  turn: t`the agent’s work on your message`,
  compaction: t`how a long conversation is shortened`,
  subagent_task: t`the tasks of its subagents`,
  subagent_answer: t`the answers of its subagents`,
  conversation: t`when a conversation starts, ends or is branched`,
  background_task: t`the background tasks`,
  artifact: t`the files made in the conversation`,
  file: t`the file you open in its viewer`,
};

/** What a refusal or a question of the plugin holds up. */
const HELD: Record<CardSubject, string> = {
  ...SUBJECTS,
  message: t`your message, before the agent reads it`,
  reply: t`the agent’s reply`,
  tool_call: t`any tool the agent uses`,
  model_request: t`a request to the model`,
  turn: t`the end of the agent’s turn, so that it goes on working`,
  compaction: t`the shortening of a long conversation`,
  subagent_task: t`the start of a subagent`,
  subagent_answer: t`the answer of a subagent`,
  conversation: t`a branch or rewind of the conversation`,
};

/** Tools by name and by pattern, as one list. */
function toolList(tools: readonly string[], patterns: readonly string[]): string {
  return formatList(
    [...tools, ...patterns.map((pattern) => t`every tool whose name matches ${pattern}`)],
    { and: true },
  );
}

type Filtered = Line<'sees'> | Line<'changes'> | Line<'stops'>;
const ofEveryTool = (line: Filtered) => line.tools.length + line.tool_patterns.length === 0;

function seen(line: Filtered): string {
  if (ofEveryTool(line)) return said(SUBJECTS, line.subject);
  const tools = toolList(line.tools, line.tool_patterns);
  if (line.subject === 'tool_result') return t`what ${tools} returns`;
  return t`what the agent asks of ${tools}`;
}

function held(line: Filtered): string {
  if (ofEveryTool(line)) return said(HELD, line.subject);
  const tools = toolList(line.tools, line.tool_patterns);
  return t`the agent’s use of ${tools}`;
}

/** What `answer` stands in for. */
function answered(line: Line<'changes'>): string {
  if (line.subject === 'reply') return t`answer in place of the model`;
  if (line.subject === 'turn') return t`answer your message in place of the agent`;
  if (ofEveryTool(line)) return t`answer in place of any tool`;
  const tools = toolList(line.tools, line.tool_patterns);
  return t`answer in place of ${tools}`;
}

const POWERS: Record<Exclude<CardPower, 'deny' | 'ask' | 'change' | 'answer'>, string> = {
  add: t`add text that the agent reads`,
  route: t`choose which model answers`,
  again: t`have a request sent to the model again`,
  compact: t`have the conversation shortened`,
  finish: t`end the agent’s turn`,
  follow_up: t`start another turn by itself`,
  note: t`add a note under the answer`,
  check: t`say whether the answer passed a check`,
  revise: t`replace the answer, and say so`,
};

/** What it does beside changing something: `undefined` for a plain change. */
function does(line: Line<'changes'>): string | undefined {
  if (line.power === 'change') return undefined;
  return line.power === 'answer' ? answered(line) : said(POWERS, line.power);
}

function changed(line: Line<'changes'>): string {
  if (line.subject === 'reply') {
    return line.shows === 'live'
      ? t`the agent’s replies, after you have seen them`
      : t`the agent’s replies, before you see them`;
  }
  if (line.subject === 'file') return t`the file you open in its viewer, when you press Save`;
  return seen(line);
}

/** A host with its port, as the person would type it. */
export function onlineHost({ host, port }: Pick<Line<'online'>, 'host' | 'port'>): string {
  return port === null ? host : `${host}:${port}`;
}

function online(line: Line<'online'>): string {
  const host = onlineHost(line);
  const { server } = line;
  if (line.place === 'this_computer') {
    return server
      ? t`${host}, a program on this computer, through its tool server ${server}`
      : t`${host}, a program on this computer`;
  }
  if (line.place === 'local_network') {
    return server
      ? t`${host}, on your local network, through its tool server ${server}`
      : t`${host}, on your local network`;
  }
  return server
    ? t`${host}, on the internet, through its tool server ${server}`
    : t`${host}, on the internet`;
}

/** One sign-in: which one it uses, and the hosts it goes to or the programs that receive it. */
export function signInSentence(
  line: Pick<PluginSignInLine, 'connection' | 'connection_title' | 'title' | 'name' | 'hosts'> & {
    servers?: readonly string[];
  },
): string {
  const hosts = formatList(line.hosts, { and: true });
  if (line.connection) {
    const connection = line.connection_title || line.connection;
    return t`Your saved connection to ${connection}, on ${hosts}`;
  }
  const secret = line.title || line.name;
  const programs = formatList(line.servers ?? [], { and: true });
  if (programs && hosts) {
    return t`A secret you give it, ${secret}, on ${hosts}, through its tool server ${programs}`;
  }
  if (programs) return t`A secret you give it, ${secret}, given to its program ${programs}`;
  return t`A secret you give it, ${secret}, on ${hosts}`;
}

function secret({ name, holder, host }: Line<'secret'>): string {
  return host ? t`Your ${name}, sent to ${host}` : t`Your ${name}, given to its program ${holder}`;
}

const IDENTITIES: Record<string, string> = {
  ssh_agent: t`Your SSH keys, from your SSH agent or ~/.ssh`,
  kerberos: t`Your Kerberos ticket`,
};

/** What a tool server signs in to other machines as the person with. */
function identity({ identity: kind, holder }: Line<'identity'>): string {
  const what = said(IDENTITIES, kind);
  return t`${what}: its tool server ${holder} can sign in to other machines as you`;
}

const named = ({ title, name }: { title: string; name: string }) =>
  title && title.toLowerCase() !== name.toLowerCase()
    ? t({ message: `${title} (${name})`, comment: 'A title and its id' })
    : title || name;

function runs(line: Line<'runs'>): string {
  const name = named(line);
  const { server } = line;
  if (line.can_change === null) {
    // Nothing declares whether it changes files, so nothing is said of them.
    if (line.part === 'mcp_server') return t`every tool of its tool server ${name}`;
    return server ? t`${name} of its tool server ${server}` : name;
  }
  if (line.part === 'mcp_server') {
    return line.can_change
      ? t`every tool of its tool server ${name}, which can change files`
      : t`every tool of its tool server ${name}, which can only read`;
  }
  if (server) {
    return line.can_change
      ? t`${name} of its tool server ${server}, which can change files`
      : t`${name} of its tool server ${server}, which can only read`;
  }
  return line.can_change ? t`${name}, which can change files` : t`${name}, which can only read`;
}

const program = (command: readonly string[]) => command.join(' ');

function handsWork(line: Line<'hands_work'>): string {
  const name = named(line);
  const { host, launcher } = line;
  const command = program(line.command);
  if (launcher) return t`${name}, an agent that its own code starts`;
  if (command) return t`${name}, the program ${command} on this computer`;
  return host ? t`${name}, an agent at ${host}` : t`${name}, an agent at an address you choose`;
}

const RUNTIMES: Record<string, string> = {
  // i18n-ignore: names of programs, the same in every language
  chromium: 'Chromium',
  // i18n-ignore: names of programs, the same in every language
  tectonic: 'Tectonic',
  documents: t`the documents helper`,
  // i18n-ignore: names of programs, the same in every language
  ripgrep: 'ripgrep',
  // i18n-ignore: names of programs, the same in every language
  github_cli: 'GitHub CLI',
};

/** A size as a person says it: whole megabytes. */
function megabytes(bytes: number): string {
  const size = formatNumber(Math.max(1, Math.round(bytes / 1e6)), 0);
  // i18n-ignore: a unit symbol
  return `${size} MB`;
}

function downloads({ runtime, size_bytes: bytes }: Line<'downloads'>): string {
  const name = RUNTIMES[runtime] ?? runtime;
  return bytes
    ? t`${name}, about ${ph({ size: megabytes(bytes) })}, the first time it is used here`
    : t`${name}, the first time it is used here`;
}

function requires({ plugin, range, marketplace }: Line<'requires'>): string {
  const wanted = range ? `${plugin} ${range}` : plugin;
  return marketplace
    ? t`the plugin ${wanted} from ${marketplace}`
    : t({ message: `the plugin ${wanted}`, comment: 'After "Needs" or "Contains"' });
}

const CAPABILITIES: Record<CardCapability, string> = {
  session: t`know which conversation it is in`,
  context: t`read and shorten what the agent has in view in the context engine (clio-core)`,
  records: t`keep records of its own in the context engine (clio-core)`,
  calls: t`read from the context engine (clio-core) what the agent’s tools did`,
  tools: t`use tools, which ask you as they do for the agent`,
  processes: t`run programs`,
  questions: t`ask you questions`,
  models: t`ask a model`,
  artifacts: t`read and add files of the conversation and their entries in the context engine (clio-core)`,
  tasks: t`run work in the background and record it in the context engine (clio-core)`,
  settings: t`keep its settings`,
  paths: t`keep files in a folder of its own`,
  web: t`read from the web`,
  file: t`read the file open in its viewer`,
  live_connections: t`any computer, with live audio, video and data connections from its views. No browser can limit where they go, so what a view shows and hears can be sent there`,
  microphone: t`hear your microphone in its views`,
  camera: t`see your camera in its views`,
  answer: t`read the agent’s answers as they are written`,
  thinking: t`read the agent’s visible thinking as it is written`,
  send_messages: t`send what you say as your message`,
  save_changes: t`save what you change in its views without you pressing Save`,
};

/** A view's title for the person. */
export const viewTitle = ({
  name,
  title,
  titles,
}: Pick<PluginViewLine, 'name' | 'title' | 'titles'>): string =>
  titles[formatLocale()] || title || name;

/** Where a view a plugin just brought is found. */
export function viewPlace(line: PluginViewLine, opens: readonly string[] = []): string {
  const title = viewTitle(line);
  if (line.view === 'viewer') {
    return opens.length
      ? t`It opens your ${formatList(opens)} files.`
      : t`${title} is under Open with… for ${formatList(line.files)} files.`;
  }
  return line.view === 'page'
    ? t`Its page ${title} is in the left bar.`
    : t`Its tab ${title} is in the workbench.`;
}

function view(line: Line<'view'>): string {
  const title = viewTitle(line);
  const files = formatList(line.files);
  if (line.view === 'viewer') return t`${title}, a viewer for ${files} files`;
  if (line.view === 'page') return t`${title}, a page in the left bar`;
  return t`${title}, a tab beside the conversation`;
}

/** What it adds to what `@` can name. */
function nameable(line: Line<'names'>): string {
  const title = viewTitle(line);
  return line.files.length
    ? t`to what @ can name: ${title}, inside ${ph({ files: formatList(line.files) })} files`
    : t`to what @ can name: ${title}`;
}

/** The parts of one kind, by name. */
function added(part: string, names: readonly string[]): string {
  const list = formatList(names, { and: true });
  const count = names.length;
  switch (part as CardPartKind) {
    case 'tool':
      return plural(count, { one: `the tool ${list}`, other: `the tools ${list}` });
    case 'command':
      return plural(count, { one: `the command ${list}`, other: `the commands ${list}` });
    case 'skill':
      return plural(count, { one: `the skill ${list}`, other: `the skills ${list}` });
    case 'reminder':
      return plural(count, {
        one: `the reminder to the agent ${list}`,
        other: `the reminders to the agent ${list}`,
      });
    case 'role':
      return plural(count, {
        one: `a model of its own to choose, ${list}`,
        other: `models of its own to choose, ${list}`,
      });
    case 'setting':
      return plural(count, { one: `the setting ${list}`, other: `the settings ${list}` });
    case 'subagent':
      return plural(count, { one: `the subagent ${list}`, other: `the subagents ${list}` });
    case 'flow':
      return plural(count, { one: `the flow ${list}`, other: `the flows ${list}` });
    case 'peer':
      return plural(count, {
        one: `the outside agent ${list}`,
        other: `the outside agents ${list}`,
      });
    case 'mcp_server':
      return plural(count, { one: `the tool server ${list}`, other: `the tool servers ${list}` });
    case 'data':
      return plural(count, {
        one: `a function its pages read from, ${list}`,
        other: `functions its pages read from, ${list}`,
      });
    case 'kernel_binding':
      return plural(count, {
        one: `the name ${list} in the agent’s scripts`,
        other: `the names ${list} in the agent’s scripts`,
      });
    default:
      return t`${list}, a part this version of the app cannot name (${part})`;
  }
}

/** Why the agent's code is not held to the card, and what that means. */
function ownAccess(line: Line<'own_access'>): string {
  if (line.part === null) {
    return t`Its code runs with your own access to this computer. It can read, change and send anything you can, beyond what is listed here.`;
  }
  const { name } = line;
  return t`One part, ${name}, runs with your own access to this computer. It can read, change and send anything you can, beyond what is listed here.`;
}

/** A part that runs beside the agent's commands, where the plugin's others run apart. */
function sharesSandbox(line: Line<'shares_sandbox'>): string {
  const { name } = line;
  return line.signs_in
    ? t`One part, ${name}, runs in the same sandbox as the agent’s commands. While it runs, the agent’s commands and other plugins’ programs there can read what it signs in with and what the plugin keeps in its data folder, sign-ins included. It can read what they can read, and looking up a computer’s name could carry something out.`
    : t`One part, ${name}, runs in the same sandbox as the agent’s commands. While it runs, the agent’s commands and other plugins’ programs there can read what the plugin keeps in its data folder, sign-ins included. It can read what they can read, and looking up a computer’s name could carry something out.`;
}

const POINTS: Record<CardPoint, string> = {
  session_start: t`when a conversation starts`,
  session_fork: t`before a conversation is branched or rewound`,
  session_end: t`when a conversation ends`,
  prompt_submit: t`when you send a message`,
  prompt_expansion: t`when a command becomes a message`,
  turn_start: t`before the agent starts on your message`,
  before_model: t`before each request to the model`,
  after_model: t`after each reply of the model`,
  model_failed: t`when a request to the model fails`,
  tool_call: t`before the agent uses a tool`,
  tool_result: t`after a tool has answered`,
  tool_batch: t`after each step of the agent`,
  step_end: t`after each step of the agent`,
  pre_compact: t`before a long conversation is shortened`,
  post_compact: t`after a long conversation was shortened`,
  subagent_start: t`before a subagent starts`,
  subagent_stop: t`when a subagent has finished`,
  stop: t`when the agent wants to stop`,
  answer: t`before the answer is saved`,
  turn_settled: t`after the agent has answered`,
};

const MAY: Record<CardPower, string> = {
  deny: t`stop it`,
  ask: t`ask you`,
  change: t`change it`,
  answer: t`answer in its place`,
  add: t`add text for the agent`,
  route: t`choose the model`,
  again: t`have it repeated`,
  compact: t`shorten the conversation`,
  finish: t`end the turn`,
  follow_up: t`start another turn`,
  note: t`add a note`,
  check: t`report a check`,
  revise: t`replace the answer`,
};

/** The author's name of a behavior, without the plugin's id before it. */
export function behaviorName({ title, name }: { title: string; name: string }): string {
  const bare = name.replace(/#\d+$/u, '').split('.').at(-1) ?? name;
  return (
    title || bare.replaceAll(/[_-]+/gu, ' ').replace(/^\p{L}/u, (first) => first.toUpperCase())
  );
}

/** A behavior with its plugin, as a record names them. A hook's id leads with its plugin's. */
export function behaviorSource(
  { hook, title, plugin }: { hook: string; title: string; plugin: string },
  nameOf: (plugin: string) => string,
): string {
  const behavior = behaviorName({ title, name: hook });
  const id = plugin || (/^([a-z0-9][a-z0-9-]*)\.[^.]+$/u.exec(hook)?.[1] ?? '');
  if (!id) return behavior;
  const from = nameOf(id);
  return t({ message: `${behavior} (${from})`, comment: 'A behavior and its plugin' });
}

/** The facts of one behavior, each a sentence, by what it is about. */
function behaviorFacts(line: PluginBehaviorLine): Record<string, string> {
  const point = said(POINTS, line.point);
  const may = formatList(
    line.powers.map((power) => said(MAY, power)),
    { and: true },
  );
  const patterns = line.tool_pattern ? [line.tool_pattern] : [];
  const tools = toolList(line.tools, patterns);
  return {
    title: t`It is called ${ph({ title: behaviorName(line) })}.`,
    point: t`It runs ${point}.`,
    may: may ? t`It can ${may}.` : t`It only watches.`,
    tools: tools ? t`It is about ${tools}.` : t`It is about every tool.`,
    purposes: line.purposes.length
      ? t`It runs on requests to the model for ${ph({ purposes: formatList(line.purposes, { and: true }) })}.`
      : t`It runs on the agent’s own requests to the model.`,
    shows:
      line.shows === 'live'
        ? t`You see a reply before it changed it.`
        : t`You see a reply after it changed it.`,
    fails: line.fail_closed
      ? t`If it fails, what it guards does not happen.`
      : t`If it fails, the work goes on without it.`,
    says: line.description
      ? t`The author says: ${ph({ description: line.description })}`
      : t`The author says nothing about it.`,
  };
}

const ABOUT_TOOLS = new Set(['tool_call', 'tool_result']);

/** One behavior that came or went, as one entry. */
function behavior(line: PluginBehaviorLine): string {
  const facts = behaviorFacts(line);
  const name = behaviorName(line);
  const said = [
    facts.point,
    facts.may,
    ...(ABOUT_TOOLS.has(line.point) ? [facts.tools] : []),
    facts.fails,
  ].join(' ');
  return t({ message: `${name}: ${said}`, comment: 'A behavior and what it does' });
}

type Phrase = [CardRowId, string];

function phraseOf(line: PluginCardLine): Phrase | undefined {
  switch (line.kind) {
    case 'sees':
      return ['sees', seen(line)];
    case 'changes': {
      const also = does(line);
      return also ? ['does', also] : ['changes', changed(line)];
    }
    case 'stops':
      return [line.power === 'ask' ? 'asks' : 'stops', held(line)];
    case 'online':
      return ['online', online(line)];
    case 'runs':
      return ['runs', runs(line)];
    case 'replaces':
      return [
        'replaces',
        t`${ph({ replaced: line.replaced })}, with its own tool ${ph({ tool: line.tool })}`,
      ];
    case 'starts': {
      const command = program(line.command);
      const { name } = line;
      return [
        'starts',
        line.part === 'hook'
          ? t`the program ${command} on this computer, for its behavior ${name}`
          : t`the program ${command} on this computer, for its tool server ${name}`,
      ];
    }
    case 'hands_work':
      return ['hands_work', handsWork(line)];
    case 'secret':
      return ['sign_ins', secret(line)];
    case 'identity':
      return ['sign_ins', identity(line)];
    case 'connection': {
      const { connection, name } = line;
      return ['sign_ins', t`Your saved connection to ${connection}, in its tool server ${name}`];
    }
    case 'sign_in':
      return ['sign_ins', signInSentence(line)];
    case 'installs':
      return [
        'installs',
        t`the Python package ${ph({ package: line.requirement || line.package })}`,
      ];
    case 'installs_npm':
      return [
        'installs',
        t`the npm package ${ph({ package: `${line.package} ${line.version}` })} and those it needs`,
      ];
    case 'downloads':
      return ['downloads', downloads(line)];
    case 'requires':
      return [line.member ? 'brings' : 'requires', requires(line)];
    case 'uses':
      return [
        // It is about where data goes, beside the hosts.
        line.capability === 'live_connections' ? 'online' : 'uses',
        said(CAPABILITIES, line.capability),
      ];
    case 'behavior':
      return ['behaviors', behavior(line)];
    case 'view':
      return ['views', view(line)];
    case 'names':
      return ['adds', nameable(line)];
    case 'own_access':
      return ['access', ownAccess(line)];
    case 'shares_sandbox':
      return ['access', sharesSandbox(line)];
    case 'project':
      return ['project', t`the files of this project`];
    case 'other': {
      const { name } = line;
      return [
        'other',
        t`It states something this version of the app cannot show (${name}). Update the app to read it.`,
      ];
    }
    case 'adds':
      return undefined; // said by kind, below
  }
}

/** Card lines as rows, in the card's order; the parts it adds are said by their kind. */
export function cardRows(lines: readonly PluginCardLine[]): CardRow[] {
  const rows = new Map<CardRowId, string[]>();
  const put = ([id, phrase]: Phrase) => {
    const phrases = rows.get(id) ?? [];
    if (!phrases.includes(phrase)) phrases.push(phrase);
    rows.set(id, phrases);
  };
  const parts = new Map<string, string[]>();
  const whole = lines.some((line) => line.kind === 'own_access' && line.part === null);
  for (const line of lines) {
    if (whole && line.kind === 'own_access' && line.part !== null) continue; // it is part of it
    const phrase = phraseOf(line);
    if (phrase) put(phrase);
    if (line.kind === 'adds') parts.set(line.part, [...(parts.get(line.part) ?? []), named(line)]);
  }
  for (const [part, names] of parts) put(['adds', added(part, names)]);
  return ORDER.flatMap((id) => {
    const phrases = rows.get(id);
    return phrases ? [{ id, heading: HEADINGS[id], phrases }] : [];
  });
}

/** Rows whose phrases are read as one list; the others have a line for each. */
export const LISTED: ReadonlySet<CardRowId> = new Set([
  'sees',
  'changes',
  'does',
  'stops',
  'asks',
  'uses',
]);

/**
 * A whole card as rows. Where the service holds the plugin to its card, that it connects to
 * nothing is said too. `elsewhere` names sign-ins and secrets shown apart, with the field to give them.
 */
export function wholeCardRows(
  card: PluginCard,
  elsewhere: ReadonlySet<string> = new Set(),
): CardRow[] {
  const rows = cardRows(
    card.lines.filter(
      (line) =>
        line.kind !== 'behavior' &&
        !((line.kind === 'sign_in' || line.kind === 'secret') && elsewhere.has(line.name)),
    ),
  );
  if (!card.confined || card.kind !== 'plugin') return rows;
  const reaches = card.lines.some(
    (line) =>
      ['online', 'sign_in', 'hands_work', 'connection', 'identity'].includes(line.kind) ||
      (line.kind === 'uses' && line.capability === 'live_connections'),
  );
  if (!reaches) {
    const nowhere: CardRow = {
      id: 'online',
      heading: HEADINGS.online,
      phrases: [t`nothing, on the internet or on your network`],
    };
    const after = rows.findLastIndex(({ id }) => ORDER.indexOf(id) < ORDER.indexOf('online'));
    rows.splice(after + 1, 0, nowhere);
  }
  return rows;
}

/** What no plugin the service holds to its card can do. */
export function confinedSentence(): string {
  return t`It cannot approve anything for you, or read ${agent}’s own files, or any password or key that this card does not list.`;
}

/** What the author says a plugin does: its own words first, then each behavior's. */
export function authorSays(card: PluginCard): string[] {
  const behaviors = card.lines.flatMap((line) => {
    if (line.kind !== 'behavior') return [];
    const name = behaviorName(line);
    const { description } = line;
    return [
      description
        ? t({
            message: `${name}: ${description}`,
            comment: 'A behavior and what the author says of it',
          })
        : name,
    ];
  });
  return [...(card.description ? [card.description] : []), ...behaviors];
}

/** One line that says something else now. */
export interface ChangedPhrase {
  key: string;
  /** What it is about. */
  name: string;
  before: string[];
  after: string[];
}

/** What says something else in a new version: only the facts that differ. */
export function changedPhrases(difference: PluginCardDifference): ChangedPhrase[] {
  return difference.changed.map(({ before, after }, index) => {
    const key = String(index);
    if (before.kind === 'behavior' && after.kind === 'behavior') {
      const was = behaviorFacts(before);
      const now = behaviorFacts(after);
      const moved = Object.keys(now).filter((fact) => was[fact] !== now[fact]);
      return {
        key,
        name: behaviorName(after),
        before: moved.map((fact) => was[fact]!),
        after: moved.map((fact) => now[fact]!),
      };
    }
    const [old] = cardRows([before]);
    const [row] = cardRows([after]);
    return {
      key,
      name: row?.heading ?? '',
      before: old?.phrases ?? [],
      after: row?.phrases ?? [],
    };
  });
}

export const isEmptyDifference = (difference: PluginCardDifference): boolean =>
  !(difference.added.length || difference.removed.length || difference.changed.length);

/** How well this app's engine keeps a plugin's page in: said when it is trusted, nowhere else. */
export function containmentSentence(containment: ViewContainment): string {
  return containment === 'contained'
    ? t`Its page can reach only what this card lists and the sites you approve. This app stops it from reaching anything else.`
    : t`Its page can load only from what this card lists and the sites you approve. This app cannot stop it from opening a bare connection to another site, which can carry a little data out, slowly.`;
}

/** The packages a version installs, once they were looked up. */
export function packagesSentence(
  packages: readonly { name: string; version: string }[],
  bytes: number | null,
): string {
  const count = packages.length;
  return bytes
    ? plural(count, {
        one: `# Python package, about ${ph({ size: megabytes(bytes) })} to download`,
        other: `# Python packages, about ${ph({ size: megabytes(bytes) })} to download`,
      })
    : plural(count, { one: '# Python package', other: '# Python packages' });
}

/** The npm packages a version installs, with where they come from and how much they take. */
export function npmSentence({ packages, hosts, size_bytes: bytes }: PluginNpm): string {
  const count = packages.length;
  const registry = formatList(hosts);
  return bytes
    ? plural(count, {
        one: `# npm package from ${ph({ registry })}, about ${ph({ size: megabytes(bytes) })} on this computer`,
        other: `# npm packages from ${ph({ registry })}, about ${ph({ size: megabytes(bytes) })} on this computer`,
      })
    : plural(count, {
        one: `# npm package from ${ph({ registry })}`,
        other: `# npm packages from ${ph({ registry })}`,
      });
}

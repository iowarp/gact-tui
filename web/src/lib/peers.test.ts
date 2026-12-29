import { describe, expect, it, vi } from 'vitest';
import { externalAgentRequest, type ExternalAgentEntry } from './external-agents';
import { decodeLivePeerCard, peerCardChanges } from './peer-card';
import {
  cardCheckBody,
  decodePeer,
  listedPeers,
  newPeerBody,
  peerChanges,
  peerDraft,
  peerFailure,
  proposedCardId,
  proposedPeerId,
} from './peers';

/** A row of `GET /v1/external-agents`, as the service sends a person's peer. */
const station = {
  id: 'station',
  source: 'person',
  agent: null,
  protocol: 'a2a',
  title: 'Weather station',
  description: 'Weather station',
  plugin_ref: 'station@clio-peers',
  marketplace: 'clio-peers',
  plugin_id: 'station',
  platforms: [],
  model_proxy: false,
  card: 'https://weather.example.org',
  endpoint: 'https://weather.example.org',
  token_set: true,
  required_skills: ['forecast'],
  editable: ['title', 'description', 'card', 'token', 'required_skills'],
  removable: true,
  workspace_mode: 'cwd',
  subagent: { id: 'station', description: '' },
  availability: { available: true, reason: '', message: '' },
} satisfies ExternalAgentEntry & Record<string, unknown>;

describe('peers over /v1/external-agents', () => {
  it('sends only what was changed, and a token only when it was given or removed', () => {
    const peer = decodePeer(station);
    const draft = peerDraft(peer);
    expect(peerChanges(peer, draft)).toEqual({});
    expect(peerChanges(peer, { ...draft, title: 'Station', token: { mode: 'remove' } })).toEqual({
      title: 'Station',
      token: null,
    });
    expect(
      peerChanges(peer, { ...draft, token: { mode: 'set', value: 'abc ' }, skills: 'a\n\nb' }),
    ).toEqual({ token: 'abc', required_skills: ['a', 'b'] });
    // Replace was chosen and nothing typed: the saved token stays.
    expect(peerChanges(peer, { ...draft, token: { mode: 'set', value: '' } })).toEqual({});
  });

  it('sends a plugin’s peer only its address and token', () => {
    const peer = decodePeer({
      ...station,
      source: 'plugin',
      card: null,
      token_set: false,
      editable: ['card', 'token'],
      removable: false,
    });
    const draft = { ...peerDraft(peer), title: 'Mine', card: ' https://a.example ' };
    expect(peerChanges(peer, draft)).toEqual({ card: 'https://a.example' });
  });

  it('adds a program with each argument as it was written', () => {
    const draft = {
      ...peerDraft(),
      id: 'publisher',
      title: 'Notebook publisher',
      command: 'notebook-agent',
      args: 'acp\n--name=my notebook\n',
      card: 'https://left-over.example',
    };
    expect(newPeerBody('acp', draft)).toEqual({
      id: 'publisher',
      protocol: 'acp',
      title: 'Notebook publisher',
      description: '',
      command: 'notebook-agent',
      args: ['acp', '--name=my notebook'],
      workspace_mode: 'cwd',
    });
  });

  it('leaves to the card what the person did not write', () => {
    const agentCard = {
      name: 'Weather station',
      description: 'Gives the forecast.',
      version: '1.0',
      provider: null,
      skills: [{ id: 'forecast', name: 'Forecast', description: '', tags: [], examples: [] }],
      fetched_at: '2026-12-29T10:00:00Z',
    };
    const peer = decodePeer({
      ...station,
      agent_card: agentCard,
      title_source: 'card',
      description_source: 'card',
      card_changed: true,
      subagent: { id: 'station', description: 'Gives the forecast.\nForecast' },
    });
    expect(peer).toMatchObject({ card: station.card, cardChanged: true });
    expect(peer.description).toBe('Gives the forecast.');
    const draft = peerDraft(peer);
    expect([draft.title, draft.description]).toEqual(['', '']);
    expect(peerChanges(peer, draft)).toEqual({});
    expect(
      newPeerBody('a2a', { ...peerDraft(), id: 'station', card: ' https://a.example ' }),
    ).toEqual({ id: 'station', protocol: 'a2a', card: 'https://a.example', required_skills: [] });

    const live = decodeLivePeerCard({
      ...agentCard,
      version: '2.0',
      skills: [{ id: 'storms', name: 'Storms' }],
      auth: { required: true, schemes: ['bearer'], supported: true, token_given: true },
      usable: true,
      problems: [],
    });
    expect(peerCardChanges(peer.keptCard!, live)).toMatchObject({
      version: { was: '1.0', now: '2.0' },
      added: [{ id: 'storms' }],
      removed: [{ id: 'forecast' }],
      changed: [],
    });
    expect(proposedCardId(live, 'https://a.example')).toBe('weather-station');
    expect(proposedCardId({ ...live, name: '天気' }, 'https://a.example/x')).toBe('a-example');
  });

  it('checks a saved token only at the peer’s own address', () => {
    const peer = decodePeer(station);
    const draft = peerDraft(peer);
    expect(cardCheckBody(draft, peer)).toEqual({ id: 'station' });
    expect(cardCheckBody({ ...draft, card: 'https://b.example' }, peer)).toEqual({
      card: 'https://b.example',
    });
    expect(cardCheckBody({ ...draft, token: { mode: 'set', value: 'abc ' } }, peer)).toEqual({
      card: station.card,
      token: 'abc',
    });
  });

  it('keeps two scripts’ peers of one id apart, and an older service’s rows read-only', () => {
    const script = { ...station, source: 'script', editable: [], removable: false };
    const { source: _source, editable: _editable, removable: _removable, ...older } = station;
    const peers = listedPeers([
      { ...script, agent: 'script/a' },
      { ...script, agent: 'script/b' },
      older,
    ]);
    expect(new Set(peers.map((peer) => peer.key)).size).toBe(3);
    expect(peers.every((peer) => !peer.editable.size && !peer.removable)).toBe(true);
  });

  it('proposes an id the service takes', () => {
    expect(proposedPeerId('  Météo & Weather  Station! ')).toBe('meteo-weather-station');
    expect(proposedPeerId('天気')).toBe('');
  });

  it('places a refusal at the field the service names', async () => {
    const refuse = async (error: string, status: number, details: Record<string, unknown>) => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          new Response(
            JSON.stringify({
              detail: { error: { error, message: 'x', details, recoverable: true } },
            }),
            { status },
          ),
        ),
      );
      try {
        await externalAgentRequest('http://clio.test', undefined, '/v1/external-agents');
      } catch (reason) {
        return peerFailure(reason);
      } finally {
        vi.unstubAllGlobals();
      }
      throw new Error('the request was not refused');
    };
    expect(await refuse('peer_auth_requires_https', 422, { field: 'card' })).toMatchObject({
      field: 'card',
    });
    expect(await refuse('peer_token_needed', 422, { field: 'token' })).toMatchObject({
      field: 'token',
    });
    expect(await refuse('a2a_card_invalid', 502, { field: 'card' })).toMatchObject({
      field: 'card',
    });
    expect(await refuse('a2a_token_refused', 401, { field: 'token' })).toMatchObject({
      field: 'token',
    });
    expect(await refuse('peer_id_taken', 409, { id: 'station' })).toMatchObject({ field: 'id' });
    expect(await refuse('peers_locked', 403, { source: 'managed' })).toMatchObject({
      locked: true,
    });
  });
});

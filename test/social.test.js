'use strict';
require('./helpers');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Social, defaults, perform, fairOrder } = require('../src/music/social');
const { control } = require('../src/api/v1/ops/player');
const { registerApiOps } = require('../src/api/v1/ops');
const { ApiOps } = require('../src/music/api-ops');
const { MusicManager } = require('../src/music/manager');
const { JsonStore } = require('../src/core/store');

const track = (id, requesterId) => ({ name: id, metadata: { requesterId } });
function setup(store = new Map()) {
    const users = new Map(['a', 'b', 'c', 'd', 'bot'].map(id =>
        [id, { id, displayName: id, user: { id, bot: id === 'bot' }, permissions: { has: () => id === 'd' } }]));
    const guild = { id: 'guild', name: 'Local', members: { cache: users, fetch: async ({ user }) => users.get(user) } };
    const queue = { id: guild.id, voiceChannel: { members: new Map(users) },
        songs: [track('now','a'),track('1','a'),track('2','a'),track('3','b'),track('4','b'),track('5','c')],
        async skip() { this.songs.shift(); } };
    const manager = {
        guilds: new Map(), client: { guilds: { cache: new Map([[guild.id,guild]]) } },
        getQueue: () => queue, distube: { getQueue: () => queue }, changed() {}, publishSync() {}, refreshPanel() {},
        translator: () => (key => key), withPlayLock: MusicManager.prototype.withPlayLock, state: MusicManager.prototype.state,
    };
    const social = manager.social = new Social(manager, store);
    manager.apiOps = new ApiOps(manager);
    registerApiOps(manager);
    const set = overrides => social.administration(guild.id, 'd', { ...defaults, enabled: true, ...overrides });
    const skip = (userId, value) => control(manager, { guildId: guild.id, userId, action: 'skip', value });
    const balance = (userId, undo = false) => manager.apiOps.run('social.balance', { guildId: guild.id, userId, undo });
    return { queue, social, set, skip, balance, manager };
}

test('normal mode skips immediately; only human listeners vote and each counts once', async () => {
    const { queue, social, set, skip } = setup();
    assert.equal(social.settings(queue.id).enabled, false);
    await skip('b');
    assert.equal(queue.songs[0].name, '1');
    await set({ percent: 75 });
    await assert.rejects(skip('bot'), { code: 'LISTENER_REQUIRED' });
    await assert.rejects(skip('absent'), { code: 'LISTENER_REQUIRED' });
    await Promise.all([skip('b'), skip('b')]);
    assert.equal(social.snapshot(queue).votes, 1);
    assert.equal(social.snapshot(queue).required, 3);
    queue.voiceChannel.members.delete('b');
    assert.equal(social.snapshot(queue).votes, 0);
    queue.songs.shift();
    assert.equal(social.snapshot(queue).votes, 0);
});

test('simultaneous web and Discord votes advance one song, stale votes cannot affect the next', async () => {
    const { queue, social, set, skip, manager } = setup();
    await set({ adminSkip: false, requesterSkip: false });
    const id = social.snapshot(queue).roundId;
    const discord = () => perform(manager, queue, 'a', 'skip', async () => { await queue.skip(); return { ok: true }; });
    const results = await Promise.allSettled([skip('d',id),discord(),skip('c',id)]);
    assert.equal(results[0].value.pendingVote, true);
    assert.equal(results[1].value.ok, true);
    assert.equal(results[2].reason.code, 'STALE');
    assert.equal(queue.songs[0].name, '1');
    assert.equal(social.snapshot(queue).votes, 0);
    await assert.rejects(skip('a',id), { code: 'STALE' });
});

test('exemptions, changes of mode, minimum votes and direct replacement guards', async () => {
    const { queue, social, set, skip } = setup();
    await set({ minimum: 4 });
    queue.songs[0].duration = 90;
    await social.guard(queue,'b','seek',30);
    for (const action of ['previous','jump','seek','replace']) {
        await assert.rejects(social.guard(queue, 'b', action, 90), { code: 'VOTE_REQUIRED' });
    }
    assert.equal((await skip('b')).pendingVote, true);
    assert.equal(social.snapshot(queue).required, 4);
    await set({enabled:false});
    assert.equal(social.snapshot(queue).votes, 0);
    await set();
    await skip('a');
    await skip('d');
    assert.equal(queue.songs[0].name, '2');
});

test('fair queue preserves requester order and undo leaves later insertions in place', async () => {
    const { queue, balance, set } = setup();
    const before = [...queue.songs];
    await set({adminBalance:true});
    await assert.rejects(balance('a'), { code:'ADMIN_REQUIRED' });
    await assert.rejects(balance('bot'), { code:'LISTENER_REQUIRED' });
    await balance('d');
    assert.deepEqual(queue.songs.map(s => s.name), ['now','1','3','5','2','4']);
    assert.equal((await balance('d')).changed,false);
    const later = track('later','d');
    queue.songs.splice(2,0,later);
    await balance('d',true);
    before.splice(2,0,later);
    assert.deepEqual(queue.songs,before);
    await assert.rejects(balance('d',true), { code:'STALE' });
    assert.deepEqual(fairOrder([]),[]);
});

test('undo never resurrects removed songs or a prior queue', async () => {
    const { queue, balance } = setup();
    await balance('a');
    queue.songs.pop();
    await assert.rejects(balance('b',true), {code:'STALE'});
    assert.equal(queue.songs.length,5);
});

test('Discord buttons, slash commands, voice and web share one live ballot', async () => {
    const { queue, manager, social, skip, set } = setup();
    await set({percent:100, requesterSkip:false, adminSkip:false});
    const guild = manager.client.guilds.cache.get('guild');
    const channel = queue.voiceChannel;
    channel.id = 'voice';
    guild.members.me = { voice: {channelId: channel.id} };
    for (const member of channel.members.values()) member.voice = {channel};
    const ctx = { manager, t: require('../src/core/i18n').forGuild(guild) };
    manager.isCurrentPanel = () => true;
    const id = social.snapshot(queue).roundId;
    const interaction = {
        client: {music:manager}, guild, guildId:queue.id, message:{id:'panel'},
        customId:'m:skip:' + id, inCachedGuild:()=>true, isChatInputCommand:()=>false, isAutocomplete:()=>false,
        isModalSubmit:()=>false, isButton:()=>true, deferUpdate:async()=>{}, followUp:async()=>{}, reply:async()=>{},
    };
    const actor = key => ({ ...interaction, user: {id:key}, member:channel.members.get(key) });
    await require('../src/handlers/interactions').route(actor('a'));
    assert.equal(social.snapshot(queue).votes,1);
    await require('../src/commands/skip').execute({...actor('b'), commandName:'skip'},ctx);
    assert.equal(social.snapshot(queue).votes,2);
    const voice = await require('../src/voice/dispatcher').dispatchVoiceCommand(manager,
        { guildId:queue.id, userId:'c', text:'ignite siguiente' }, { settings:{enabled:true,tts_feedback_enabled:false} });
    assert.equal(voice.result.pendingVote,true);
    assert.equal(social.snapshot(queue).votes,3);
    await skip('d',id);
    assert.equal(queue.songs[0].name,'1');
    await require('../src/handlers/interactions').route(actor('a'));
    assert.equal(social.snapshot(queue).votes,0);
});

test('admin permissions are rechecked when the cached Discord role is stale', async () => {
    const {manager,skip,set,balance} = setup();
    await set({adminBalance:true});
    manager.client.guilds.cache.get('guild').members.fetch = async () => ({user:{bot:false},permissions:{has:()=>false}});
    await assert.rejects(balance('d'), {code:'ADMIN_REQUIRED'});
    await assert.rejects(skip('d'), {code:'ADMIN_REQUIRED'});
});

test('admin settings and bounded audit survive restart and remain guild-scoped', async t => {
    const fs = require('node:fs/promises');
    const dir = await fs.mkdtemp(require('node:path').join(require('node:os').tmpdir(), 'ignite-social-'));
    t.after(() => fs.rm(dir, {recursive:true,force:true}));
    const store = await new JsonStore(dir).initialize();
    const { social, set, skip } = setup(store);
    await assert.rejects(social.administration('guild','b'), {code:'ADMIN_REQUIRED'});
    await assert.rejects(social.administration('other','d'), {code:'ADMIN_REQUIRED'});
    await set({percent:60});
    await skip('b');
    const restored = setup(await new JsonStore(dir).initialize()).social;
    const data = await restored.administration('guild','d');
    assert.equal(data.settings.percent,60);
    assert.equal(restored.settings('other').enabled,false);
    assert.deepEqual(data.events.map(e => e.action),['vote','enable']);
    const memory = setup().social;
    for (let i=0;i<120;i++) await memory.record('guild','b','play','secret query');
    const audit = await memory.administration('guild','d');
    assert.equal(audit.events.length,100);
    assert.equal(JSON.stringify(audit).includes('secret query'),false);
});

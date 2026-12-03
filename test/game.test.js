import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { botFinishTurn, drawOpeningCards, games, seatByOpeningCards, validDeclaration, wheel } from '../rummy.js';
import { adultOn } from '../accounts.js';

test('age eligibility counts the actual birthday', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  assert.equal(adultOn('2008-12-02',now),true);
  assert.equal(adultOn('2008-12-03',now),false);
  assert.equal(adultOn('2000-02-30',now),false);
});

test('two decks supply unique cards to all eight players', () => {
  const table = {players:Array.from({length:8},() => ({}))};
  games.rummy.deal(table,0);
  assert.ok(table.players.every(p => p.hand.length === 13));
  const cards = [...table.players.flatMap(p => p.hand), ...table.deck, ...table.discards];
  assert.equal(cards.length,108);
  assert.equal(new Set(cards.map(c => c.id)).size,108);
});

test('opening cards are unique and rank ace high with suit tie breaks', () => {
  const table = {players:Array.from({length:8},() => ({}))};
  drawOpeningCards(table,0);
  assert.equal(new Set(table.players.map(p => p.openingCard.id)).size,8);
  assert.ok(table.players.every(p => p.openingCard.rank > 0));
  table.players = [
    {openingCard:{rank:1,suit:'♦'}}, {openingCard:{rank:3,suit:'♣'}},
    {openingCard:{rank:12,suit:'♥'}}, {openingCard:{rank:1,suit:'♠'}},
    {openingCard:{rank:10,suit:'♠'}}
  ];
  seatByOpeningCards(table,4200);
  assert.deepEqual(table.players.map(({openingCard:{rank,suit}}) => [rank,suit]),
    [[1,'♠'],[1,'♦'],[12,'♥'],[10,'♠'],[3,'♣']]);
});
test('declarations require two runs and allow a high ace', () => {
  const cards = (suit,...ranks) => ranks.map(rank => ({suit,rank}));
  const groups = [
    cards('♠',12,13,1), cards('♥',4,5,6), cards('♦',9,10,11),
    ['♠','♥','♣','♦'].map(suit => ({suit,rank:7}))
  ];
  assert.equal(validDeclaration(groups,2),true);
  groups[0] = cards('♠',13,1,2);
  assert.equal(validDeclaration(groups,8),false);
  assert.equal(wheel.filter(w=>!w.coins).reduce((sum,w)=>sum+w.weight,0),250);
});

test('bot declares a winning hand without discarding the open pickup', () => {
  const hand = [
    ...[1,2,3,4].map(rank => ({rank,suit:'♠'})),
    ...[5,6,7,8,9,10].map(rank => ({rank,suit:'♥'})),
    ...['♣','♦','♥'].map(suit => ({rank:12,suit})),
    {rank:9,suit:'♣'}
  ].map((card,id) => ({...card,id}));
  const result = botFinishTurn({players:[{hand}],turn:0,wild:11,openDraw:9});
  assert.equal(result.action,'declare');
  assert.equal(result.card,13);
  assert.equal(validDeclaration(result.groups.map(group => group.map(id => hand[id])),11),true);
});

test('online table isolation, capacity, countdown, turns and wallet limits', {timeout:45000}, async () => {
  const dir = await mkdtemp(join(tmpdir(),'funrummy-'));
  const server = spawn(process.execPath,['server.js'],{env:{...process.env,PORT:'0',DB_PATH:join(dir,'test.sqlite')},stdio:['ignore','pipe','inherit']});
  try {
    const [line] = await Promise.race([
      once(server.stdout,'data'),
      once(server,'exit').then(([code]) => { throw new Error('Test server exited with code '+code); })
    ]);
    const base = 'http://127.0.0.1:'+String(line).match(/port (\d+)/)[1];
    const client = ({sharedCookie, tabGuest = false} = {}) => {
      let cookie;
      let session;
      return async (action, data) => {
        const headers = cookie || sharedCookie ? {Cookie:cookie || sharedCookie} : {};
        if (session) headers['X-Funrummy-Session'] = session;
        if (action) headers['Content-Type'] = 'application/json';
        const path = tabGuest ? '/api/tab-guest' : '/api';
        const response = await fetch(base+path,{headers,method:action?'POST':'GET',body:action?JSON.stringify({action,...data}):undefined});
        cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie;
        session = response.headers.get('x-funrummy-session') ?? session;
        if (tabGuest) assert.equal(cookie,undefined);
        return response.json();
      };
    };
    assert.match(await (await fetch(base)).text(), /Fun Rummy/);
    const credentials = username => ({username,password:'testing-accounts-123'});
    const profile = username => ({...credentials(username),birthDate:'1999-02-28',gender:'female',avatar:3});
    async function addPlayer(player, username) {
      const signedIn = await player('register',profile(username));
      assert.equal(signedIn.account.username,username);
      return player;
    }
    const anonymous = client();
    assert.match((await anonymous('join',{stake:100})).error,/Sign in/);
    assert.match((await anonymous('register',{...profile('Underage'),birthDate:'2020-01-01'})).error,/18 or older/);
    const mainAccount = await fetch(base+'/api',{
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({action:'register',...profile('Player1')})
    });
    const sharedCookie = mainAccount.headers.get('set-cookie').split(';')[0];
    const players = [
      client({sharedCookie}), client({sharedCookie, tabGuest:true}),
      ...Array.from({length:6},() => client())
    ];
    assert.equal((await players[1]()).account,null);
    for (const [index, player] of players.slice(1).entries()) await addPlayer(player,'Player'+(index+2));
    const solo = await addPlayer(client(),'Solo');
    const first = await players[0]('join',{stake:100});
    assert.equal(first.coins,2400);
    assert.equal(first.table.phase,'waiting');
    assert.equal(first.table.deadline-first.now,30000);
    for (const player of players.slice(1)) assert.equal((await player('join',{stake:100})).table.id,first.table.id);
    assert.equal((await players[0]()).table.players.findIndex(player => player.me),0);
    assert.equal((await players[1]()).table.players.findIndex(player => player.me),1);
    const overflow = await addPlayer(client(),'Overflow');
    assert.notEqual((await overflow('join',{stake:100})).table.id,first.table.id);
    const soloJoin = await solo('join',{stake:50});
    assert.notEqual(soloJoin.table.id,first.table.id);
    assert.equal(soloJoin.table.players.length,1);
    for (let i=0;i<3;i++) assert.equal((await solo('spin')).spins,2-i);
    assert.match((await solo('spin')).error,/used/);
    await new Promise(resolve => setTimeout(resolve,Math.max(0,soloJoin.table.deadline-Date.now())+100));
    const opening = await players[0]();
    assert.equal(opening.table.phase,'opening-draw');
    assert.equal(opening.table.hand.length,0);
    assert.ok(opening.table.players.every(player => player.openingCard.rank));
    assert.ok(opening.table.players.every(player => !player.bot));
    const soloOpening = await solo();
    assert.equal(soloOpening.table.phase,'opening-draw');
    assert.equal(soloOpening.table.players.length,2);
    assert.equal(soloOpening.table.players.find(player => player.bot).name,'Rummy Bot');
    assert.match((await players[0]('draw',{pile:'closed'})).error,/Wait/);
    await new Promise(resolve => setTimeout(resolve,4250));
    const seating = await players[0]();
    assert.equal(seating.table.phase,'seating');
    const firstPlayer = players[seating.table.players[0].openingIndex];
    const secondPlayer = players[seating.table.players[1].openingIndex];
    await new Promise(resolve => setTimeout(resolve,1850));
    const playing = await players[0]();
    assert.equal(playing.table.phase,'playing');
    assert.equal(playing.table.players.length,8);
    assert.equal(playing.table.hand.length,13);
    assert.ok(playing.table.players.every(player=>!('hand' in player)));
    assert.match((await secondPlayer('draw',{pile:'closed'})).error,/Wait/);
    const drawn = await firstPlayer('draw',{pile:'closed'});
    assert.equal(drawn.table.hand.length,14);
    const discarded = await firstPlayer('discard',{card:drawn.table.hand.at(-1).id});
    assert.equal(discarded.table.hand.length,13);
    assert.equal((await secondPlayer()).table.myTurn,true);
    const soloTurn = await solo();
    assert.equal(soloTurn.table.phase,'playing');
    assert.equal(soloTurn.table.hand.length,13);
    if (soloTurn.table.myTurn) {
      const drawn = await solo('draw',{pile:'closed'});
      assert.equal((await solo('discard',{card:drawn.table.hand.at(-1).id})).table.myTurn,false);
    }
    await new Promise(resolve => setTimeout(resolve,1600));
    const afterBot = await solo();
    assert.ok(afterBot.table.myTurn || afterBot.table.phase === 'finished');
    assert.equal(afterBot.table.players.find(player => player.bot).count,13);

    const recovering = await addPlayer(client(),'Recovering');
    const opponent = await addPlayer(client(),'Opponent');
    const match = await recovering('join',{stake:200});
    await opponent('join',{stake:200});
    const db = new DatabaseSync(join(dir,'test.sqlite'));
    function setDeadline(remaining, turnEnds = remaining) {
      const state = JSON.parse(db.prepare('SELECT data FROM state WHERE id = 1').get().data);
      const table = state.tables[match.table.id];
      table.deadline = Date.now() + remaining;
      if (table.phase === 'playing') table.turnEndsAt = Date.now() + turnEnds;
      db.prepare('UPDATE state SET data = ? WHERE id = 1').run(JSON.stringify(state));
    }
    try {
      setDeadline(-1000);
      assert.equal((await recovering()).table.phase,'opening-draw');
      setDeadline(-1000);
      assert.equal((await recovering()).table.phase,'seating');
      setDeadline(-1000);
      const start = await recovering();
      if (!start.table.myTurn) {
        const drawn = await opponent('draw',{pile:'closed'});
        await opponent('discard',{card:drawn.table.hand.at(-1).id});
      }
      const firstTurn = await recovering();
      assert.ok(firstTurn.table.turnEndsAt - firstTurn.now > 44000);
      assert.equal(firstTurn.table.deadline - firstTurn.table.turnEndsAt,30000);
      setDeadline(20000,-1000);
      const drawnInGrace = await recovering('draw',{pile:'closed'});
      assert.equal(drawnInGrace.table.hand.length,14);
      for (let misses = 1; misses <= 3; misses++) {
        setDeadline(-1000);
        const skipped = await recovering();
        const seat = skipped.table.players.find(player => player.me);
        assert.equal(seat.missedTurns,misses);
        assert.equal(Boolean(seat.out),misses === 3);
        if (misses === 3) {
          assert.equal(skipped.table.phase,'finished');
          assert.equal(skipped.coins,2300);
          assert.equal((await opponent()).coins,2700);
          break;
        }
        assert.equal(skipped.table.hand.length,13);
        const drawn = await opponent('draw',{pile:'closed'});
        const discarded = await opponent('discard',{card:drawn.table.hand.at(-1).id});
        assert.equal(discarded.table.deadline - discarded.now,30000);
        assert.equal(discarded.table.deadline,discarded.table.turnEndsAt);
      }
    } finally { db.close(); }
    const updated = await recovering('profile',{username:'Returning',gender:'nonbinary',avatar:7});
    assert.equal(updated.account.avatar,7);
    assert.equal(updated.account.gender,'nonbinary');
    assert.equal((await recovering('logout')).account,null);
    assert.match((await recovering('join',{stake:50})).error,/Sign in/);
    const returning = await recovering('login',credentials('returning'));
    assert.equal(returning.coins,2300);
    assert.equal(returning.account.username,'Returning');
    assert.equal(returning.account.avatar,7);
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server,'exit');
      server.kill();
      await done;
    }
    await rm(dir,{recursive:true,force:true});
  }
});

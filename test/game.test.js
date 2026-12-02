import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { games, validDeclaration, wheel } from '../rummy.js';

test('two decks supply unique cards to all eight players', () => {
  const table = {players:Array.from({length:8},() => ({}))};
  games.rummy.deal(table,0);
  assert.ok(table.players.every(p => p.hand.length === 13));
  const cards = [...table.players.flatMap(p => p.hand), ...table.deck, ...table.discards];
  assert.equal(cards.length,108);
  assert.equal(new Set(cards.map(c => c.id)).size,108);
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
        cookie ||= response.headers.get('set-cookie')?.split(';')[0];
        session ||= response.headers.get('x-funrummy-session');
        if (tabGuest) assert.equal(cookie,undefined);
        return response.json();
      };
    };
    assert.match(await (await fetch(base)).text(), /Fun Rummy/);
    const sharedCookie = (await fetch(base+'/api')).headers.get('set-cookie').split(';')[0];
    const players = [
      client({sharedCookie}), client({sharedCookie, tabGuest:true}),
      ...Array.from({length:6},() => client())
    ];
    const solo = client();
    const first = await players[0]('join',{stake:100});
    assert.equal(first.coins,2400);
    assert.equal(first.table.phase,'waiting');
    assert.equal(first.table.deadline-first.now,30000);
    for (const player of players.slice(1)) assert.equal((await player('join',{stake:100})).table.id,first.table.id);
    assert.equal((await players[0]()).table.players.findIndex(player => player.me),0);
    assert.equal((await players[1]()).table.players.findIndex(player => player.me),1);
    assert.notEqual((await client()('join',{stake:100})).table.id,first.table.id);
    assert.notEqual((await solo('join',{stake:50})).table.id,first.table.id);
    for (let i=0;i<3;i++) assert.equal((await solo('spin')).spins,2-i);
    assert.match((await solo('spin')).error,/used/);
    await new Promise(resolve => setTimeout(resolve,30100));
    const playing = await players[0]();
    assert.equal(playing.table.phase,'playing');
    assert.equal(playing.table.players.length,8);
    assert.equal(playing.table.hand.length,13);
    assert.ok(playing.table.players.every(player=>!('hand' in player)));
    assert.match((await players[1]('draw',{pile:'closed'})).error,/Wait/);
    const drawn = await players[0]('draw',{pile:'closed'});
    assert.equal(drawn.table.hand.length,14);
    const discarded = await players[0]('discard',{card:drawn.table.hand.at(-1).id});
    assert.equal(discarded.table.hand.length,13);
    assert.equal((await players[1]()).table.myTurn,true);
    const refund = await solo();
    assert.equal(refund.table,undefined);
    assert.ok(refund.coins >= 2500);

    const recovering = client();
    const opponent = client();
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
      const firstTurn = await recovering();
      assert.equal(firstTurn.table.turnEndsAt - firstTurn.now,45000);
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
  } finally {
    if (server.exitCode === null && server.signalCode === null) {
      const done = once(server,'exit');
      server.kill();
      await done;
    }
    await rm(dir,{recursive:true,force:true});
  }
});

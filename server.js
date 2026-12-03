import { createServer } from 'node:http';
import { randomBytes, randomInt, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { botDrawPile, botFinishTurn, drawOpeningCards, games, packs, seatByOpeningCards, shuffle, stakes, startTurn, validDeclaration, wheel } from './rummy.js';
import { publicAvatar, register, sessionKey, signIn, updateProfile } from './accounts.js';

const db = new DatabaseSync(process.env.DB_PATH || 'funrummy.sqlite');
db.exec("CREATE TABLE IF NOT EXISTS state (id INTEGER PRIMARY KEY, data TEXT NOT NULL)");
const load = db.prepare('SELECT data FROM state WHERE id = 1');
const save = db.prepare('INSERT OR REPLACE INTO state VALUES (1, ?)');
const fail = message => { throw new Error(message); };
const week = now => Math.floor((now + 3 * 86400000) / (7 * 86400000));
const tableOf = (state,id) => Object.values(state.tables).find(t => t.players.some(p => p.id === id));
const advance = (table,now) => {
  do { table.turn = (table.turn + 1) % table.players.length; } while (table.players[table.turn].out);
  startTurn(table, now);
};

function finish(state, table, winner, now) {
  table.phase = 'finished';
  table.winner = winner.id;
  table.deadline = now + 120000;
  if (!winner.bot) state.users[winner.id].coins += table.stake * table.players.length;
}

function leave(state, table, user, now) {
  const player = table.players.find(p => p.id === user.id);
  if (table.phase === 'waiting' || table.phase === 'finished') {
    if (table.phase === 'waiting') user.coins += table.stake;
    table.players = table.players.filter(p => p.id !== user.id);
    if (!table.players.some(p => !p.bot)) delete state.tables[table.id];
    return;
  }
  if (player.out) return;
  player.out = true;
  const remaining = table.players.filter(p => !p.out);
  if (remaining.length === 1) finish(state,table,remaining[0],now);
  else if (table.phase === 'playing' && table.players[table.turn] === player) {
    if (table.drawn) table.discards.push(player.hand.pop());
    advance(table,now);
  }
  if (table.phase === 'playing') table.deck.unshift(...shuffle(player.hand.splice(0)));
}

function tick(state, now) {
  for (const table of Object.values(state.tables)) {
    if (table.phase === 'playing' && table.turnEndsAt == null) {
      table.turnEndsAt = table.deadline;
      table.deadline += 30000;
    }
    if (table.phase === 'playing' && table.players[table.turn].bot && table.botMoveAt <= now) {
      const bot = table.players[table.turn];
      if (!table.drawn) handle(state,bot,{action:'draw',pile:botDrawPile(table)},now);
      handle(state,bot,botFinishTurn(table),now);
      continue;
    }
    if (table.deadline > now) continue;
    if (table.phase === 'waiting') {
      if (table.players.length === 1) table.players.push({id:randomUUID(),bot:true,hand:[]});
      drawOpeningCards(table,now);
    } else if (table.phase === 'opening-draw') seatByOpeningCards(table,now);
    else if (table.phase === 'seating') games[table.game].deal(table,now);
    else if (table.phase === 'playing') {
      const player = table.players[table.turn];
      player.missedTurns = (player.missedTurns ?? 0) + 1;
      if (table.drawn) {
        const card = player.hand.pop();
        if (table.openDraw === card.id) table.discards.push(card);
        else table.deck.unshift(card);
        table.drawn = false;
      }
      if (player.missedTurns >= 3) {
        leave(state,table,state.users[player.id],now);
      } else {
        advance(table,now);
      }
    } else delete state.tables[table.id];
  }
}

function handle(state, user, body, now) {
  const table = tableOf(state,user.id);
  if (body.action === 'join') {
    if (table) fail('Leave your current table first.');
    const {stake} = body;
    if (!stakes.includes(stake)) fail('Choose an available stake.');
    if (user.coins < stake) fail('You need more Fun Coins for this table.');
    const room = Object.values(state.tables).find(t => t.game === 'rummy' && t.stake === stake && t.phase === 'waiting' && t.players.length < 8)
      || {id:randomUUID(), game:'rummy', stake, phase:'waiting', players:[], deadline:now+30000};
    room.players.push({id:user.id, seat:room.players.length+1, hand:[]});
    state.tables[room.id] = room;
    user.coins -= stake;
  } else if (body.action === 'spin') {
    if (user.spins >= 3) fail('Your weekly spins are used.');
    let roll = randomInt(1000);
    const index = wheel.findIndex(wedge => (roll -= wedge.weight) < 0);
    user.lastSpin = {index, id:randomUUID()};
    user.spins++;
    user.coins += wheel[index].coins;
  } else if (body.action === 'leave') {
    if (table) leave(state,table,user,now);
  } else {
    if (table?.phase !== 'playing' || table.players[table.turn].id !== user.id) fail('Wait for your turn.');
    const {hand} = table.players[table.turn];
    if (body.action === 'draw') {
      if (table.drawn) fail('You already drew a card.');
      if (body.pile === 'open') {
        const card = table.discards.at(-1);
        if (!card || card.rank === 0 || card.rank === table.wild) fail('Draw from the closed pile.');
        table.openDraw = card.id;
        hand.push(table.discards.pop());
      } else if (body.pile === 'closed') {
        if (!table.deck.length && table.discards.length > 1) table.deck = shuffle(table.discards.splice(0,table.discards.length-1));
        if (!table.deck.length) fail('Draw from the open pile.');
        hand.push(table.deck.pop());
      } else fail('Choose a pile.');
      table.drawn = true;
    } else if (body.action === 'discard' || body.action === 'declare') {
      if (!table.drawn) fail('Draw a card first.');
      const index = hand.findIndex(c => c.id === body.card);
      if (index < 0 || body.card === table.openDraw) fail('Choose another card to discard.');
      if (body.action === 'declare') {
        const rest = hand.filter(card => card.id !== body.card);
        const groups = body.groups;
        if (!Array.isArray(groups) || groups.length > 6 || groups.some(g => !Array.isArray(g) || g.length > 13)) fail('Group your remaining 13 cards.');
        const ids = groups.flat();
        if (ids.length !== 13 || new Set(ids).size !== 13 || !rest.every(c => ids.includes(c.id))) fail('Group each remaining card exactly once.');
        if (!validDeclaration(groups.map(g => g.map(id => rest.find(c => c.id === id))),table.wild)) fail('You need valid groups, including two sequences and one pure sequence.');
        table.discards.push(...hand.splice(index,1));
        finish(state,table,table.players[table.turn],now);
      } else {
        table.discards.push(...hand.splice(index,1));
        advance(table,now);
      }
    } else fail('Unknown action.');
  }
}

const assets = new Map([['/','index.html'],['/style.css','style.css'],['/app.js','app.js']]);
const types = {'html':'text/html','css':'text/css','js':'text/javascript'};
const loginAttempts = new Map();
setInterval(() => loginAttempts.clear(),60000).unref();
const send = (res,status,value) => {
  res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'});
  res.end(JSON.stringify(value));
};
const server = createServer(async (req,res) => {
  const path = new URL(req.url,'http://localhost').pathname;
  const photoName = /^\/avatar\/([a-z0-9_]{3,24})$/i.exec(path)?.[1];
  if (req.method === 'GET' && photoName) {
    const snapshot = load.get();
    const photo = snapshot && Object.values(JSON.parse(snapshot.data).users)
      .find(user => user.account && user.name === photoName)?.photo;
    if (!photo) return send(res,404,{error:'Avatar unavailable.'});
    res.writeHead(200,{'Content-Type':'image/jpeg','X-Content-Type-Options':'nosniff','Cache-Control':'no-cache'});
    return res.end(Buffer.from(photo,'base64'));
  }
  if (req.method === 'GET' && assets.has(path)) {
    const file = assets.get(path);
    res.writeHead(200,{
      'Content-Type':types[file.split('.').pop()]+'; charset=utf-8',
      'Cache-Control':'no-cache'
    });
    res.end(await readFile(new URL('./public/'+file,import.meta.url)));
    return;
  }
  const tabGuest = path === '/api/tab-guest';
  if ((!tabGuest && path !== '/api') || !['GET','POST'].includes(req.method)) return send(res,404,{error:'Page unavailable.'});
  let body;
  if (req.method === 'POST') {
    if (!req.headers['content-type']?.startsWith('application/json')) return send(res,415,{error:'Expected JSON.'});
    try {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 100000) return send(res,413,{error:'Request too large.'});
      }
      body = JSON.parse(raw);
      if (!body || typeof body.action !== 'string') throw new Error();
    } catch { return send(res,400,{error:'Invalid request.'}); }
  }
  if (body && ['login','register'].includes(body.action)) {
    const ip = req.socket.remoteAddress;
    const attempts = loginAttempts.get(ip) ?? 0;
    if (attempts >= 40) return send(res,429,{error:'Too many sign-in attempts. Try again in a minute.'});
    loginAttempts.set(ip,attempts+1);
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = load.get();
    const state = row ? JSON.parse(row.data) : {users:{},tables:{}};
    const token = tabGuest
      ? req.headers['x-funrummy-session']?.match(/^[a-f0-9]{64}$/)?.[0]
      : req.headers.cookie?.match(/(?:^|; )funrummy=([a-f0-9]{64})(?:;|$)/)?.[1];
    const now = Date.now();
    state.sessions ??= {};
    for (const [key,session] of Object.entries(state.sessions)) {
      if (session.expires <= now) delete state.sessions[key];
    }
    const key = token && sessionKey(token);
    const session = key && state.sessions[key];
    let user = session && state.users[session.id];
    function setSession(nextToken) {
      if (tabGuest) res.setHeader('X-Funrummy-Session',nextToken || 'signed-out');
      else {
        const secure = process.env.SECURE_COOKIES === '1' ? '; Secure' : '';
        res.setHeader('Set-Cookie','funrummy='+nextToken+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+(nextToken ? 2592000 : 0)+secure);
      }
    }
    tick(state,now);
    let error;
    if (body) {
      try {
        if (body.action === 'register' || body.action === 'login') {
          if (user) fail('Sign out before switching accounts.');
          const previousGuest = token && state.users[token];
          user = body.action === 'register'
            ? register(state,previousGuest?.account ? undefined : previousGuest,body,now,week(now))
            : signIn(state,body);
          const nextToken = randomBytes(32).toString('hex');
          state.sessions[sessionKey(nextToken)] = {id:user.id, expires:now+30*86400000};
          setSession(nextToken);
        } else if (body.action === 'logout') {
          if (key) delete state.sessions[key];
          setSession('');
          user = undefined;
        } else if (!user) fail('Sign in to play.');
        else if (body.action === 'profile') updateProfile(state,user,body);
        else {
          if (user.week !== week(now)) {
            user.week = week(now); user.spins = 0; user.lastSpin = null;
          }
          handle(state,user,body,now);
        }
      } catch (e) { error = e.message; }
    }
    if (user && user.week !== week(now)) {
      user.week = week(now); user.spins = 0; user.lastSpin = null;
    }
    if (!user) {
      save.run(JSON.stringify(state));
      db.exec('COMMIT');
      return send(res,error ? 401 : 200,{error,now,account:null,wheel,packs,stakes});
    }
    const table = tableOf(state,user.id);
    const view = table && {
      id:table.id, stake:table.stake, phase:table.phase, deadline:table.deadline, turnEndsAt:table.turnEndsAt,
      openingStartedAt:table.openingStartedAt, openingOrder:table.openingOrder,
      players:table.players.map((p,i) => ({name:p.bot ? 'Rummy Bot' : state.users[p.id].name,
        avatar:p.bot ? 'bot' : publicAvatar(state.users[p.id]), bot:p.bot, me:p.id===user.id, count:p.hand.length,
        out:p.out, missedTurns:p.missedTurns ?? 0, active:table.turn===i && table.phase==='playing', won:table.winner===p.id,
        openingCard:p.openingCard, openingIndex:p.openingIndex})),
      hand:table.players.find(p => p.id === user.id).hand, wild:table.wild, drawn:table.drawn,
      myTurn:table.players[table.turn]?.id===user.id, discard:table.discards?.at(-1),
      won:table.winner===user.id
    };
    save.run(JSON.stringify(state));
    db.exec('COMMIT');
    send(res,error?400:200,{error, now, coins:user.coins, name:user.name, spins:3-user.spins,
      account:{username:user.name,gender:user.gender,avatar:user.avatar,avatarSource:publicAvatar(user)},
      spin:user.lastSpin, wheel, packs, stakes, table:view,
      waiting:stakes.map(stake => Object.values(state.tables).filter(t=>t.stake===stake && t.phase==='waiting').reduce((n,t)=>n+t.players.length,0))});
  } catch (error) {
    db.exec('ROLLBACK');
    console.error(error);
    send(res,500,{error:'Table service is temporarily unavailable.'});
  }
});
server.listen(Number(process.env.PORT || 3000),'0.0.0.0', () => console.log('Fun Rummy listening on port '+server.address().port));

const $ = id => document.getElementById(id);
const number = new Intl.NumberFormat(navigator.language);
const rupees = new Intl.NumberFormat(navigator.language,{style:'currency',currency:'INR',maximumFractionDigits:0});
const rank = value => ['Joker','A','2','3','4','5','6','7','8','9','10','J','Q','K'][value];
const jokerSymbol = '🃏';
const maxGroups = 6;
const isJoker = (card, wild) => card.rank === 0 || card.rank === wild;
const tabGuest = new URLSearchParams(location.search).has('second-player');
const tabSessionKey = 'funrummy-tab-session';
if (tabGuest) {
  document.querySelector('.brand').href = '/?second-player';
  $('second-player').hidden = true;
  document.title = 'Second player · ' + document.title;
}
let state;
let busy = false;
let groups = [];
const selected = new Set();
let handKey;
let round;
let timerOffset;
let rotation = 0;
let spinning = false;
let celebrated;
let errorTimer;

function button(text, fn) {
  const element = document.createElement('button');
  element.textContent = text;
  element.onclick = fn;
  return element;
}

function report(error) {
  $('error').textContent = error;
  $('error').hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { $('error').hidden = true; },4000);
}

async function request(action) {
  if (busy) return false;
  busy = true;
  try {
    const headers = {};
    if (action) headers['Content-Type'] = 'application/json';
    const session = tabGuest && sessionStorage.getItem(tabSessionKey);
    if (session) headers['X-Funrummy-Session'] = session;
    const response = await fetch(tabGuest ? '/api/tab-guest' : '/api',{
      method:action ? 'POST' : 'GET',
      credentials:tabGuest ? 'omit' : 'same-origin',
      headers,
      body:action ? JSON.stringify(action) : undefined
    });
    const newSession = response.headers.get('X-Funrummy-Session');
    if (tabGuest && newSession) sessionStorage.setItem(tabSessionKey,newSession);
    const data = await response.json();
    if (!data.stakes) throw new Error(data.error);
    state = data;
    timerOffset = Date.now() - data.now;
    render();
    if (data.error) report(data.error);
    return response.ok;
  } catch (error) {
    report(error.message || 'Check your connection.');
    return false;
  } finally { busy = false; }
}

function render() {
  $('coins').textContent = number.format(state.coins);
  $('spin-summary').textContent = state.spins + ' of 3 free spins available';
  $('spin').disabled = spinning || state.spins === 0;
  if (!spinning && !$('wheel-status').textContent) $('wheel-status').textContent = $('spin-summary').textContent;
  if (!$('wheel').children.length) {
    state.wheel.forEach((wedge,index) => {
      const label = document.createElement('span');
      label.textContent = wedge.coins ? number.format(wedge.coins) : 'Better luck next time';
      label.style.transform = 'translate(-50%,-50%) rotate('+(30+60*index)+'deg) translateY(-76px)';
      $('wheel').append(label);
    });
    state.packs.forEach(pack => {
      const row = document.createElement('div');
      row.className = 'pack';
      const title = document.createElement('b');
      title.textContent = number.format(pack.coins)+' Fun Coins';
      row.append(title,rupees.format(pack.inr));
      $('packs').append(row);
    });
  }
  $('lobby').hidden = Boolean(state.table);
  $('game').hidden = !state.table;
  if (state.table) renderGame(state.table);
  else renderLobby();
}

let lobbyKey;
function renderLobby() {
  const key = JSON.stringify([state.waiting,state.coins]);
  if (key === lobbyKey) return;
  lobbyKey = key;
  $('stakes').replaceChildren(...state.stakes.map((stake,index) => {
    const item = document.createElement('article');
    item.className = 'stake';
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.textContent = ['♠','♥','♣','♦'][index%4];
    chip.setAttribute('aria-hidden','true');
    const text = document.createElement('div');
    const label = document.createElement('b');
    label.textContent = number.format(stake)+' coins';
    const waiting = document.createElement('small');
    waiting.textContent = state.waiting[index] ? state.waiting[index]+' waiting' : 'Open table';
    text.append(label,waiting);
    const join = button('Take seat', () => request({action:'join',stake}));
    join.setAttribute('aria-label','Take seat for '+number.format(stake)+' Fun Coins');
    join.disabled = state.coins < stake;
    item.append(chip,text,join);
    return item;
  }));
}

let tableKey;
const avatars = ['👩🏽','👨🏻','👩🏼‍🦱','👨🏾‍🦱','👩🏻‍🦰','👨🏼‍🦰','👩🏾‍🦱','👨🏽'];

function pileButton(label, card, action) {
  const control = button('',action);
  control.className = 'pile';
  control.setAttribute('aria-label',card ? label+' · '+rank(card.rank)+' '+card.suit : label);
  const face = document.createElement('span');
  face.className = 'pile-card';
  face.setAttribute('aria-hidden','true');
  if (card) {
    face.classList.add('pile-face');
    if (/[♥♦]/.test(card.suit)) face.classList.add('red');
    const corner = document.createElement('span');
    corner.className = 'pile-corner';
    corner.textContent = card.rank ? rank(card.rank)+card.suit : '★';
    const pip = document.createElement('span');
    pip.className = 'pile-pip';
    pip.textContent = card.suit;
    face.append(corner,pip,corner.cloneNode(true));
  } else face.classList.add(label === 'Closed deck' ? 'pile-back' : 'pile-empty');
  control.append(face,label);
  return control;
}

function renderGame(table) {
  if (round !== table.id) {
    round = table.id;
    selected.clear();
    groups = [];
  }
  const key = JSON.stringify(table);
  if (key === tableKey) return;
  tableKey = key;
  $('table-title').textContent = number.format(table.stake)+' coin table';
  $('leave').textContent = table.phase === 'finished' ? 'Back to lobby' : 'Leave table';
  const mySeat = table.players.findIndex(player => player.me);
  $('seats').replaceChildren(...Array.from({length:8},(_,position) => {
    const index = (mySeat + position) % 8;
    const player = table.players[index];
    const seat = document.createElement('div');
    seat.className = 'seat'+(player?.active?' active':'')+(player?.out?' out':'')+(player?.won?' won':'');
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden','true');
    avatar.textContent = player ? avatars[index] : '♙';
    const timer = document.createElement('span');
    timer.className = 'seat-timer';
    timer.setAttribute('aria-hidden','true');
    avatar.append(timer);
    const detail = document.createElement('small');
    detail.textContent = !player ? 'Available' : player.won ? 'Winner' : player.out ? 'Forfeited' : table.phase === 'waiting' ? 'Ready' : player.count+' cards';
    if (player?.missedTurns && !player.out && !player.won) detail.textContent += ' · '+player.missedTurns+' missed';
    const name = document.createElement('span');
    name.className = 'seat-name';
    name.textContent = player?.me ? 'You' : player?.name || 'Empty seat';
    seat.append(avatar,name,detail);
    return seat;
  }));
  $('piles').replaceChildren();
  if (table.phase !== 'waiting') {
    const closed = pileButton('Closed deck',null,() => request({action:'draw',pile:'closed'}));
    const top = table.discard;
    const open = pileButton('Discard pile',top,() => request({action:'draw',pile:'open'}));
    closed.disabled = table.phase !== 'playing' || !table.myTurn || table.drawn;
    open.disabled = closed.disabled || !top || !top.rank || top.rank === table.wild;
    const wild = document.createElement('span');
    wild.className = 'wild-indicator';
    wild.setAttribute('role','img');
    wild.setAttribute('aria-label','Wild joker '+rank(table.wild));
    wild.append(rank(table.wild),jokerSymbol);
    $('piles').append(closed,open,wild);
  }
  renderClock();
  if (table.won && celebrated !== table.id) {
    celebrated = table.id;
    celebrate();
  }
  const ids = new Set(table.hand.map(card => card.id));
  groups = groups.map(group => group.filter(id => ids.has(id))).filter(group => group.length);
  for (const id of selected) if (!ids.has(id)) selected.delete(id);
  renderHand();
}

function sortHand(cards) {
  return [...cards].sort((a,b) => a.suit.localeCompare(b.suit) || a.rank-b.rank);
}

function drawnCard(table) {
  return table.drawn && table.myTurn ? table.hand.at(-1) : undefined;
}

function renderHand() {
  const t = state.table;
  const key = JSON.stringify([t.id,t.hand,groups,[...selected],t.phase,t.myTurn,t.drawn]);
  if (key === handKey) return;
  handKey = key;
  const byId = new Map(t.hand.map(c => [c.id,c]));
  const grouped = groups.flat();
  const drawn = drawnCard(t);
  const cards = [...grouped.map(id => byId.get(id)),...sortHand(t.hand.filter(c => !grouped.includes(c.id)))]
    .filter(card => card !== drawn);
  if (drawn) cards.push(drawn);
  $('hand').replaceChildren(...cards.map(card => {
    const groupIndex = groups.findIndex(group => group.includes(card.id));
    const element = button('',() => {
      if (groupIndex !== -1) {
        if (card === drawn) {
          groups[groupIndex] = groups[groupIndex].filter(id => id !== card.id);
          groups = groups.filter(group => group.length);
          selected.add(card.id);
        } else groups = groups.filter(group => !group.includes(card.id));
      } else if (selected.has(card.id)) selected.delete(card.id);
      else selected.add(card.id);
      renderHand();
    });
    const corner = document.createElement('span');
    corner.className = 'hand-corner';
    const value = document.createElement('b');
    value.textContent = card.rank ? rank(card.rank) : 'J';
    corner.append(value,card.suit);
    const joker = isJoker(card,t.wild);
    if (joker) {
      const marker = document.createElement('small');
      marker.textContent = jokerSymbol;
      corner.append(marker);
    }
    const pip = document.createElement('span');
    pip.className = 'hand-pip';
    pip.textContent = card.rank ? card.suit : jokerSymbol;
    element.append(corner,pip);
    element.className = ['card',/[♥♦]/.test(card.suit)&&'red',selected.has(card.id)&&'selected',
      groupIndex !== -1 && 'grouped',card === drawn && 'new-card'].filter(Boolean).join(' ');
    if (groupIndex !== -1) element.dataset.group = groupIndex;
    element.setAttribute('aria-label',rank(card.rank)+' '+card.suit+(joker && card.rank ? ', wild joker' : '')+
      (groupIndex !== -1 ? ', group '+(groupIndex+1) : '')+(card === drawn ? ', newly drawn' : ''));
    element.setAttribute('aria-pressed',selected.has(card.id));
    return element;
  }));
  $('actions').hidden = t.phase !== 'playing' || t.players.find(p=>p.me)?.out;
  $('group').disabled = !selected.size || groups.length >= maxGroups;
  $('auto-group').disabled = !cards.length;
  $('clear').disabled = !groups.length && !selected.size;
  $('discard').disabled = !t.myTurn || !t.drawn || selected.size !== 1;
  $('declare').disabled = $('discard').disabled || grouped.length !== 13 || groups.some(group => group.length < 3);
}

function renderClock() {
  const t = state?.table;
  if (!t) return;
  const now = Date.now() - timerOffset;
  const active = t.players.find(player => player.active);
  const grace = active && now >= t.turnEndsAt && t.turnEndsAt < t.deadline;
  const end = active && !grace ? t.turnEndsAt : t.deadline;
  const remaining = Math.max(0,(end - now)/1000);
  const seconds = Math.ceil(remaining);
  const timer = document.querySelector('.seat.active .seat-timer');
  if (timer && active) {
    const duration = grace || active.missedTurns ? 30 : 45;
    const elapsed = (1 - Math.min(1,remaining/duration))*45;
    const yellow = Math.max(0,Math.min(1,elapsed-20));
    const red = Math.max(0,Math.min(1,elapsed-36));
    const color = grace ? '#ff6363' : `rgb(${Math.round(75+145*yellow+35*red)} ${Math.round(224-48*yellow-77*red)} ${Math.round(140-89*yellow+48*red)})`;
    timer.style.setProperty('--timer-color',color);
    timer.style.setProperty('--timer-left',Math.min(1,remaining/duration)*100+'%');
    timer.textContent = seconds;
  }
  const status = t.phase === 'waiting' ? 'Waiting for players · '+seconds+'s'
    : t.phase === 'finished' ? (t.won ? 'You won the hand!' : (t.players.find(p=>p.won)?.name || 'Another player')+' won the hand.')
    : (t.players.find(p=>p.me)?.out ? 'You forfeited this hand' : t.myTurn ? (t.drawn ? 'Your turn · Discard or declare' : 'Your turn · Draw a card')
    : 'Waiting for '+(active?.name || 'the next player'))+(grace ? ' · Grace period' : '')+' · '+seconds+'s';
  $('status').textContent = status;
}

function celebrate() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i=0;i<42;i++) {
    const particle = document.createElement('i');
    particle.className = 'confetti';
    particle.style.background = ['#ffce65','#79e3bc','#f68ca0','#a797ff'][i%4];
    particle.style.setProperty('--x',(Math.random()*84-42)+'vw');
    particle.style.setProperty('--y',(Math.random()*58-14)+'vh');
    particle.style.setProperty('--r',(Math.random()*900)+'deg');
    document.body.append(particle);
    particle.addEventListener('animationend',() => particle.remove());
  }
}

document.querySelectorAll('[data-dialog]').forEach(element => {
  element.onclick = () => $(element.dataset.dialog).showModal();
});
$('leave').onclick = () => request({action:'leave'});
$('group').onclick = () => {
  if (!selected.size || groups.length >= maxGroups) return;
  groups.push([...selected]);
  selected.clear();
  renderHand();
};
$('auto-group').onclick = () => {
  const table = state.table;
  const bySuit = new Map();
  for (const card of sortHand(table.hand)) {
    const suit = isJoker(card,table.wild) ? 'joker' : card.suit;
    if (!bySuit.has(suit)) bySuit.set(suit,[]);
    bySuit.get(suit).push(card.id);
  }
  groups = [...bySuit.values()];
  selected.clear();
  renderHand();
};
$('clear').onclick = () => { groups = []; selected.clear(); renderHand(); };
for (const action of ['discard','declare']) {
  $(action).onclick = async () => {
    if (await request({action,card:[...selected][0],groups})) {
      selected.clear();
      if (state.table) renderHand();
    }
  };
}
$('spin').onclick = async () => {
  if (busy || spinning) return;
  spinning = true;
  $('spin').disabled = true;
  $('wheel-status').textContent = 'Spinning…';
  if (!await request({action:'spin'})) {
    spinning = false;
    $('wheel-status').textContent = $('spin-summary').textContent;
    if (state) render();
    return;
  }
  const {index} = state.spin;
  const target = 360-(30+60*index);
  rotation += 1440+(target-rotation%360+360)%360;
  $('wheel').style.transform = 'rotate('+rotation+'deg)';
  setTimeout(() => {
    const {coins} = state.wheel[index];
    $('wheel-status').textContent = coins ? 'You won '+number.format(coins)+' Fun Coins!' : 'Better luck next time';
    spinning = false;
    $('spin').disabled = !state.spins;
    if (coins) celebrate();
  },matchMedia('(prefers-reduced-motion: reduce)').matches?30:2450);
};
request();
setInterval(() => request(),1200);
setInterval(renderClock,100);

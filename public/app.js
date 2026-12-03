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
let requestFinished;
let groups = [];
let handOrder = [];
let draggedCardId;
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
  if ($('profile').open) {
    $('profile-error').textContent = error;
    $('profile-error').hidden = false;
    return;
  }
  $('error').textContent = error;
  $('error').hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { $('error').hidden = true; },4000);
}

async function request(action) {
  while (busy) {
    if (!action) return false;
    await requestFinished;
  }
  let finishRequest;
  requestFinished = new Promise(resolve => { finishRequest = resolve; });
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
    if (tabGuest && newSession === 'signed-out') sessionStorage.removeItem(tabSessionKey);
    else if (tabGuest && newSession) sessionStorage.setItem(tabSessionKey,newSession);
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
  } finally {
    busy = false;
    finishRequest();
  }
}

function render() {
  const signedIn = Boolean(state.account);
  $('account-access').hidden = signedIn;
  for (const id of ['wallet','wheel-nav','profile-nav']) $(id).hidden = !signedIn;
  if (!signedIn) {
    $('lobby').hidden = true;
    $('game').hidden = true;
    $('profile').close();
    return;
  }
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
  const enteringTable = Boolean(state.table) && $('game').hidden;
  $('lobby').hidden = Boolean(state.table);
  $('game').hidden = !state.table;
  if (state.table) renderGame(state.table);
  else renderLobby();
  if (enteringTable) {
    if (location.hash === '#tables') history.replaceState(history.state,'',location.pathname+location.search);
    window.scrollTo({top:0,behavior:'instant'});
  }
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
const avatars = ['👩🏻','👩🏽','👩🏼‍🦱','👩🏻‍🦰','👩🏾‍🦱','👨🏻','👨🏽','👨🏾‍🦱','👨🏼‍🦰','👨🏿'];
const seatPositions = {
  1: ['bottom'],
  2: ['bottom','top'],
  3: ['bottom','top-left','top-right'],
  4: ['bottom','left','top','right'],
  5: ['bottom','left','top-left','top-right','right'],
  6: ['bottom','left','top-left','top','top-right','right'],
  7: ['bottom','bottom-left','left','top-left','top-right','right','bottom-right'],
  8: ['bottom','bottom-left','left','top-left','top','top-right','right','bottom-right']
};

function cardFace(card, closed = false) {
  const face = document.createElement('span');
  face.className = 'pile-card';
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
  } else face.classList.add(closed ? 'pile-back' : 'pile-empty');
  return face;
}

function pileButton(label, card, action) {
  const control = button('',action);
  control.className = 'pile';
  control.setAttribute('aria-label',card ? label+' · '+rank(card.rank)+' '+card.suit : label);
  const face = cardFace(card,label === 'Closed deck');
  face.setAttribute('aria-hidden','true');
  control.append(face,label);
  return control;
}

function animateSeatChanges(seats, previousPositions) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (const element of seats.querySelectorAll('[data-opening-key]')) {
    const previous = previousPositions.get(element.dataset.openingKey);
    if (!previous) continue;
    const {left,top} = element.getBoundingClientRect();
    element.animate([
      {translate:`${previous.left-left}px ${previous.top-top}px`},
      {translate:'0px 0px'}
    ],{duration:540,easing:'ease-in-out'});
  }
}

let previousPhase;
function renderGame(table) {
  if (round !== table.id) {
    round = table.id;
    selected.clear();
    groups = [];
    handOrder = [];
    draggedCardId = undefined;
  }
  const key = JSON.stringify(table);
  if (key === tableKey) return;
  tableKey = key;
  const openingDraw = table.phase === 'opening-draw';
  const seating = table.phase === 'seating';
  const opening = openingDraw || seating;
  const direction = table.openingOrder ? -1 : 1;
  const firstSeat = seating ? table.players.findIndex(player => !player.out) : -1;
  const seats = $('seats');
  const previousPositions = new Map();
  if (seating && previousPhase === 'opening-draw') {
    for (const element of seats.querySelectorAll('[data-opening-key]')) {
      previousPositions.set(element.dataset.openingKey,element.getBoundingClientRect());
    }
  }
  previousPhase = table.phase;
  $('table-title').textContent = number.format(table.stake)+' coin table';
  $('leave').textContent = table.phase === 'finished' ? 'Back to lobby' : 'Leave table';
  const mySeat = table.players.findIndex(player => player.me);
  seats.replaceChildren(...seatPositions[table.players.length].flatMap((location,position) => {
    const index = (mySeat + direction*position + table.players.length) % table.players.length;
    const player = table.players[index];
    const seat = document.createElement('div');
    seat.className = 'seat'+(player?.active?' active':'')+(player?.out?' out':'')+(player?.won?' won':'');
    seat.dataset.position = location;
    const avatar = document.createElement('span');
    avatar.className = 'avatar';
    avatar.setAttribute('aria-hidden','true');
    if (player.bot) avatar.textContent = '🤖';
    else if (typeof player.avatar === 'string') {
      const photo = document.createElement('img');
      photo.src = player.avatar;
      photo.alt = '';
      avatar.append(photo);
    } else avatar.textContent = avatars[player.avatar ?? index];
    const timer = document.createElement('span');
    timer.className = 'seat-timer';
    timer.setAttribute('aria-hidden','true');
    avatar.append(timer);
    const detail = document.createElement('small');
    detail.textContent = player.won ? 'Winner' : player.out ? 'Forfeited' : opening ? (index === firstSeat ? 'Plays first' : '') :
      table.phase === 'waiting' ? 'Ready' : player.count+' cards';
    if (player?.missedTurns && !player.out && !player.won) detail.textContent += ' · '+player.missedTurns+' missed';
    const name = document.createElement('span');
    name.className = 'seat-name';
    name.textContent = player.me ? 'You' : player.name;
    seat.append(avatar,name,detail);
    if (!opening || !player.openingCard) return [seat];
    seat.dataset.openingKey = 'seat-'+player.openingIndex;
    const dealt = cardFace(player.openingCard);
    dealt.classList.add('opening-card');
    dealt.dataset.position = location;
    dealt.dataset.openingKey = 'card-'+player.openingIndex;
    dealt.setAttribute('role','img');
    dealt.setAttribute('aria-label',player.name+' drew '+rank(player.openingCard.rank)+' '+player.openingCard.suit);
    if (openingDraw) {
      dealt.classList.add('dealing');
      const elapsed = Math.max(0,Date.now()-timerOffset-table.openingStartedAt);
      dealt.style.animationDelay = (player.openingIndex*220-elapsed)+'ms';
    }
    return [seat,dealt];
  }));
  const piles = $('piles');
  piles.replaceChildren();
  piles.classList.toggle('opening-piles',opening);
  if (opening) {
    const deck = cardFace(null,true);
    deck.setAttribute('role','img');
    deck.setAttribute('aria-label','Opening deck');
    piles.append(deck);
    if (previousPositions.size) animateSeatChanges(seats,previousPositions);
  } else if (table.phase !== 'waiting' && table.wild) {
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
  handOrder = handOrder.filter(id => ids.has(id));
  const ordered = new Set(handOrder);
  const drawn = drawnCard(table);
  handOrder.push(...sortHand(table.hand.filter(card => !ordered.has(card.id) && card !== drawn)).map(card => card.id));
  if (drawn && !ordered.has(drawn.id)) handOrder.push(drawn.id);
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

function groupsWithout(ids) {
  return groups.map(group => group.filter(id => !ids.has(id))).filter(group => group.length);
}

function moveCard(id, target, after) {
  if (id === undefined || id === target) return;
  const sourceIndex = handOrder.indexOf(id);
  const targetIndex = handOrder.indexOf(target);
  if (sourceIndex < 0 || targetIndex < 0) return;
  groups = groupsWithout(new Set([id]));
  const targetGroup = groups.find(group => group.includes(target));
  const offset = Number(after);
  if (targetGroup) targetGroup.splice(targetGroup.indexOf(target) + offset,0,id);
  handOrder.splice(sourceIndex,1);
  handOrder.splice(handOrder.indexOf(target) + offset,0,id);
  renderHand();
}

function renderHand() {
  const t = state.table;
  const key = JSON.stringify([t.id,t.hand,handOrder,groups,[...selected],t.phase,t.myTurn,t.drawn]);
  if (key === handKey) return;
  handKey = key;
  const byId = new Map(t.hand.map(c => [c.id,c]));
  const drawn = drawnCard(t);
  const cards = handOrder.map(id => byId.get(id));
  const membership = cards.map(card => groups.findIndex(group => group.includes(card.id)));
  const groupBreaks = membership.map((group,index) => index > 0 && group !== membership[index-1]);
  $('hand').replaceChildren(...cards.map((card,index) => {
    const groupIndex = membership[index];
    const element = button('',() => {
      if (selected.has(card.id)) selected.delete(card.id);
      else selected.add(card.id);
      renderHand();
    });
    element.draggable = true;
    element.ondragstart = event => {
      draggedCardId = card.id;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain',String(card.id));
    };
    element.ondragend = () => { draggedCardId = undefined; };
    element.ondragover = event => {
      if (draggedCardId === undefined || draggedCardId === card.id) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    };
    element.ondrop = event => {
      event.preventDefault();
      const {left,width} = element.getBoundingClientRect();
      const next = element.nextElementSibling;
      const visibleWidth = next ? Math.min(width,next.getBoundingClientRect().left-left) : width;
      moveCard(draggedCardId,card.id,event.clientX >= left + visibleWidth/2);
      draggedCardId = undefined;
    };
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
      groupIndex !== -1 && 'grouped',groupBreaks[index] && 'group-break',
      card === drawn && 'new-card'].filter(Boolean).join(' ');
    if (groupIndex !== -1) element.dataset.group = groupIndex;
    element.setAttribute('aria-label',rank(card.rank)+' '+card.suit+(joker && card.rank ? ', wild joker' : '')+
      (groupIndex !== -1 ? ', group '+(groupIndex+1) : '')+(card === drawn ? ', newly drawn' : ''));
    element.setAttribute('aria-pressed',selected.has(card.id));
    return element;
  }));
  $('actions').hidden = t.phase !== 'playing' || t.players.find(p=>p.me)?.out;
  $('group').disabled = !selected.size || groupsWithout(selected).length >= maxGroups;
  $('auto-group').disabled = !cards.length;
  $('clear').disabled = !groups.length && !selected.size;
  $('discard').disabled = !t.myTurn || !t.drawn || selected.size !== 1;
  const declaration = groupsWithout(selected);
  $('declare').disabled = $('discard').disabled || declaration.flat().length !== 13 || declaration.some(group => group.length < 3);
}

function renderClock() {
  const t = state?.table;
  if (!t) return;
  const now = Date.now() - timerOffset;
  const active = t.players.find(player => player.active);
  const first = t.phase === 'seating' && t.players.find(player => !player.out);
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
  const status = t.phase === 'waiting' ? (t.players.length === 1 ? 'Waiting for players · Bot joins in ' : 'Waiting for players · ')+seconds+'s'
    : t.phase === 'opening-draw' ? 'Drawing opening cards · Highest card plays first'
    : first ? 'Seating players · '+(first.me ? 'You play first' : first.name+' plays first')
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
  element.onclick = () => {
    if (element.dataset.dialog === 'profile') fillProfile();
    $(element.dataset.dialog).showModal();
  };
});

for (const fields of document.querySelectorAll('.profile-fields')) {
  fields.append($('profile-fields').content.cloneNode(true));
  const options = fields.querySelector('.avatar-options');
  for (const [heading,start] of [['Female avatars',0],['Male avatars',5]]) {
    const row = document.createElement('div');
    const title = document.createElement('span');
    title.textContent = heading;
    row.append(title);
    for (let index = start; index < start+5; index++) {
      const label = document.createElement('label');
      const choice = document.createElement('input');
      choice.type = 'radio';
      choice.name = 'avatar';
      choice.value = index;
      choice.defaultChecked = index === 0;
      choice.setAttribute('aria-label',heading.slice(0,-1)+' '+(index-start+1));
      label.append(choice,avatars[index]);
      row.append(label);
    }
    options.append(row);
  }
  fields.querySelector('[name="photo"]').onchange = event => {
    if (event.target.files.length) fields.querySelector('[value="photo"]').checked = true;
  };
}

function fillProfile() {
  const form = $('profile-form');
  form.reset();
  const {username,gender,avatar,avatarSource} = state.account;
  form.elements.username.value = username;
  form.elements.gender.value = gender;
  form.elements.avatar.value = avatar;
  const photo = form.querySelector('.current-photo');
  photo.hidden = avatar !== 'photo';
  if (avatar === 'photo') photo.src = avatarSource;
  $('profile-error').hidden = true;
}

async function avatarPhoto(file) {
  if (file.size > 15*1024*1024) throw new Error('Choose a photo under 15 MB.');
  let photo;
  try { photo = await createImageBitmap(file); }
  catch { throw new Error('Choose an image your browser can open, such as a JPEG or PNG.'); }
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 192;
    const size = Math.min(photo.width,photo.height);
    canvas.getContext('2d').drawImage(photo,(photo.width-size)/2,(photo.height-size)/2,size,size,0,0,192,192);
    return canvas.toDataURL('image/jpeg',.83).split(',')[1];
  } finally { photo.close(); }
}

function showRegistration(show) {
  $('login-form').hidden = show;
  $('register-form').hidden = !show;
  $('error').hidden = true;
}
$('show-register').onclick = () => showRegistration(true);
$('show-login').onclick = () => showRegistration(false);
for (const action of ['login','register','profile']) {
  const form = $(action+'-form');
  form.onsubmit = async event => {
    event.preventDefault();
    const submit = form.querySelector('button.primary');
    if (submit.disabled) return;
    submit.disabled = true;
    try {
      const body = Object.fromEntries(new FormData(form));
      const file = body.photo;
      delete body.photo;
      if (body.avatar === 'photo' && file.size) body.photo = await avatarPhoto(file);
      else if (body.avatar !== undefined && body.avatar !== 'photo') body.avatar = Number(body.avatar);
      if (await request({...body,action})) {
        form.reset();
        $('error').hidden = true;
        if (action === 'profile') $('profile').close();
        else showRegistration(false);
      }
    } catch (error) { report(error.message); }
    finally { submit.disabled = false; }
  };
}
$('logout').onclick = async () => {
  if (await request({action:'logout'})) showRegistration(false);
};
$('leave').onclick = () => request({action:'leave'});
$('group').onclick = () => {
  const remaining = groupsWithout(selected);
  if (!selected.size || remaining.length >= maxGroups) return;
  const grouped = handOrder.filter(id => selected.has(id));
  const groupedIds = new Set(remaining.flat());
  const loose = handOrder.filter(id => !selected.has(id) && !groupedIds.has(id));
  handOrder = [
    ...grouped,
    ...handOrder.filter(id => !selected.has(id) && (loose.length !== 1 || id !== loose[0])),
    ...(loose.length === 1 ? loose : [])
  ];
  groups = [grouped,...remaining];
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
  handOrder = groups.flat();
  selected.clear();
  renderHand();
};
$('clear').onclick = () => { groups = []; selected.clear(); renderHand(); };
for (const action of ['discard','declare']) {
  $(action).onclick = async () => {
    if (await request({action,card:[...selected][0],groups:groupsWithout(selected)})) {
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
setInterval(() => { if (!state || state.account) request(); },1200);
setInterval(renderClock,100);

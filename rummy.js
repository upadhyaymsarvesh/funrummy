import { randomInt } from 'node:crypto';

export const stakes = [10, 50, 100, 200, 500, 1000];
export const wheel = [
  {coins:0, weight:125}, {coins:1000, weight:340}, {coins:5000, weight:50},
  {coins:0, weight:125}, {coins:1000, weight:340}, {coins:10000, weight:20}
];
export const packs = [
  {id:'funcoins_10000', coins:10000, inr:500},
  {id:'funcoins_25000', coins:25000, inr:1000},
  {id:'funcoins_100000', coins:100000, inr:2500}
];

export function shuffle(cards) {
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

export function twoDecks() {
  const cards = [];
  for (let deck = 0; deck < 2; deck++) {
    for (const suit of ['♠','♥','♣','♦']) {
      for (let rank = 1; rank <= 13; rank++) cards.push({id:cards.length,suit,rank});
    }
    for (let i = 0; i < 2; i++) cards.push({id:cards.length,suit:'★',rank:0});
  }
  return shuffle(cards);
}

function sequence(cards, wild, substitute) {
  const natural = cards.filter(card => card.rank && (!substitute || card.rank !== wild));
  if (!natural.length || natural.some(card => card.suit !== natural[0].suit)) return false;
  return [false,true].some(highAce => {
    const ranks = natural.map(card => highAce && card.rank === 1 ? 14 : card.rank);
    if (new Set(ranks).size !== ranks.length) return false;
    const min = highAce ? 2 : 1;
    const max = highAce ? 14 : 13;
    return Math.max(min, Math.max(...ranks) - cards.length + 1) <= Math.min(Math.min(...ranks), max - cards.length + 1);
  });
}

function set(cards, wild) {
  if (cards.length > 4) return false;
  const natural = cards.filter(card => card.rank && card.rank !== wild);
  return natural.length > 0 && natural.every(card => card.rank === natural[0].rank)
    && new Set(natural.map(card => card.suit)).size === natural.length;
}

export function validDeclaration(groups, wild) {
  if (groups.flat().length !== 13) return false;
  let runs = 0;
  let pure = 0;
  for (const cards of groups) {
    if (cards.length < 3) return false;
    if (cards.every(card => card.rank) && sequence(cards, wild, false)) { pure++; runs++; }
    else if (sequence(cards, wild, true)) runs++;
    else if (!set(cards, wild)) return false;
  }
  return pure >= 1 && runs >= 2;
}

export function startTurn(table, now) {
  const player = table.players[table.turn];
  const recovering = Boolean(player.missedTurns);
  table.drawn = false;
  table.openDraw = null;
  table.botMoveAt = player.bot ? now + 1500 : null;
  table.turnEndsAt = now + (recovering ? 30000 : 45000);
  table.deadline = table.turnEndsAt + (recovering ? 0 : 30000);
}

function cardValue(card, hand, wild) {
  if (!card.rank || card.rank === wild) return 20;
  return hand.reduce((value,other) => {
    if (other.id === card.id || !other.rank || other.rank === wild) return value;
    if (other.rank === card.rank && other.suit !== card.suit) return value+2;
    if (other.suit !== card.suit) return value;
    const gap = Math.abs(other.rank-card.rank);
    if (gap === 1 || gap === 12) return value+3;
    return value + (gap === 2 || gap === 11 ? 1 : 0);
  },0);
}

export function botDrawPile(table) {
  const hand = table.players[table.turn].hand;
  const open = table.discards.at(-1);
  if (!open?.rank || open.rank === table.wild) return 'closed';
  const value = cardValue(open,hand,table.wild);
  const weakest = Math.min(...hand.map(card => cardValue(card,hand,table.wild)));
  return value >= 3 && value > weakest ? 'open' : 'closed';
}

export function botFinishTurn(table) {
  const hand = table.players[table.turn].hand;
  const candidates = hand.filter(card => card.id !== table.openDraw)
    .map(card => ({card,value:cardValue(card,hand,table.wild)}))
    .sort((a,b) => a.value-b.value);
  const full = (1 << hand.length)-1;
  const melds = hand.map(() => []);
  for (let mask = 1; mask < full; mask++) {
    const cards = hand.filter((_,index) => mask & (1 << index));
    if (cards.length < 3 || cards.length > 13) continue;
    const pure = cards.every(card => card.rank) && sequence(cards,table.wild,false);
    const run = pure || sequence(cards,table.wild,true);
    if (run || set(cards,table.wild)) {
      const firstIndex = Math.log2(mask & -mask);
      melds[firstIndex].push({mask,ids:cards.map(card => card.id),pure,run});
    }
  }
  function partition(left, runs, pure) {
    if (!left) return runs >= 2 && pure ? [] : null;
    for (const meld of melds[Math.log2(left & -left)]) {
      if ((meld.mask & left) !== meld.mask) continue;
      const remaining = partition(left ^ meld.mask,runs+Number(meld.run),pure || meld.pure);
      if (remaining) return [meld.ids,...remaining];
    }
    return null;
  }
  for (const {card} of candidates) {
    const groups = partition(full ^ (1 << hand.indexOf(card)),0,false);
    if (groups) return {action:'declare',card:card.id,groups};
  }
  return {action:'discard',card:candidates[0].card.id};
}

// Aces rank high. Suits break ties in spades, hearts, diamonds, clubs order.
const openingSuits = ['♣','♦','♥','♠'];
const openingRank = card => (card.rank === 1 ? 14 : card.rank)*4 + openingSuits.indexOf(card.suit);

export function drawOpeningCards(table, now) {
  const deck = twoDecks().filter(card => card.id < 52);
  table.players.forEach((player,index) => {
    player.openingCard = deck.pop();
    player.openingIndex = index;
  });
  table.phase = 'opening-draw';
  table.openingStartedAt = now;
  table.deadline = now + 4200;
}

export function seatByOpeningCards(table, now) {
  table.players.sort((a,b) => openingRank(b.openingCard) - openingRank(a.openingCard));
  table.openingOrder = true;
  table.phase = 'seating';
  table.deadline = now + 1800;
}

export const games = {
  rummy: {
    deal(table, now) {
      table.deck = twoDecks();
      table.wild = randomInt(1,14);
      for (const player of table.players) {
        if (!player.out) player.hand = table.deck.splice(-13);
        delete player.openingCard;
        delete player.openingIndex;
      }
      table.discards = [table.deck.pop()];
      table.turn = table.players.findIndex(player => !player.out);
      delete table.openingStartedAt;
      startTurn(table, now);
      table.phase = 'playing';
    }
  }
};

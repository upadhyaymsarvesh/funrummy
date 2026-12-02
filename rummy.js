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
  const recovering = Boolean(table.players[table.turn].missedTurns);
  table.drawn = false;
  table.openDraw = null;
  table.turnEndsAt = now + (recovering ? 30000 : 45000);
  table.deadline = table.turnEndsAt + (recovering ? 0 : 30000);
}

export const games = {
  rummy: {
    deal(table, now) {
      table.deck = twoDecks();
      table.wild = randomInt(1,14);
      for (const player of table.players) player.hand = table.deck.splice(-13);
      table.discards = [table.deck.pop()];
      table.turn = 0;
      startTurn(table, now);
      table.phase = 'playing';
    }
  }
};

'use strict';
/**
 * What there is to own.
 *
 * Prices and ids live here, on the service, so they can change without every player needing a
 * new jar. The client only renders what the service tells it.
 */
const ITEMS = [
  // marks
  { id: 'mark_diamond',  kind: 'mark',   value: '◆', name: 'Diamond',   price: 0 },
  { id: 'mark_dot',      kind: 'mark',   value: '●', name: 'Dot',       price: 30 },
  { id: 'mark_star',     kind: 'mark',   value: '★', name: 'Star',      price: 50 },
  { id: 'mark_sparkle',  kind: 'mark',   value: '✦', name: 'Sparkle',   price: 100 },
  { id: 'mark_floret',   kind: 'mark',   value: '❖', name: 'Floret',    price: 150 },
  { id: 'mark_orb',      kind: 'mark',   value: '⟡', name: 'Orb',       price: 150 },
  { id: 'mark_v',        kind: 'mark',   value: 'V',      name: 'Vesper V',  price: 200 },
  // colours
  { id: 'col_blue',      kind: 'colour', value: '3495DB', name: 'Vesper blue', price: 0 },
  { id: 'col_green',     kind: 'colour', value: '42C98A', name: 'Green',     price: 50 },
  { id: 'col_purple',    kind: 'colour', value: 'B07BFF', name: 'Purple',    price: 50 },
  { id: 'col_gold',      kind: 'colour', value: 'F0C070', name: 'Gold',      price: 80 },
  { id: 'col_rose',      kind: 'colour', value: 'FF4F7A', name: 'Rose',      price: 80 },
  { id: 'col_white',     kind: 'colour', value: 'FFFFFF', name: 'White',     price: 120 },
  { id: 'col_cyan',      kind: 'colour', value: '5BE8F0', name: 'Cyan',      price: 150 },
  { id: 'col_ember',     kind: 'colour', value: 'FF8A3D', name: 'Ember',     price: 200 },
  { id: 'col_frost',     kind: 'colour', value: 'BFE4FF', name: 'Frost',     price: 200 },
];

/**
 * Bundles: several cosmetics for fewer coins than buying them one at a time, plus one that
 * is a gamble. Everything here is paid for in coins earned by playing. There is no way to
 * buy coins and no real money anywhere in this, by design.
 */
const BUNDLES = [
  { id: 'bun_starter', name: 'Starter pack', price: 60,
    contents: ['mark_dot', 'col_green'], note: 'Dot and Green, 20 off' },
  { id: 'bun_winter',  name: 'Winter pack',  price: 250,
    contents: ['col_frost', 'mark_star', 'mark_sparkle'], note: 'Frost, Star and Sparkle, 50 off' },
  { id: 'bun_bold',    name: 'Bold pack',    price: 420,
    contents: ['col_ember', 'mark_floret', 'mark_orb'], note: 'Ember, Floret and Orb, 80 off' },
  { id: 'bun_mystery', name: 'Mystery bundle', price: 200, random: 3,
    contents: [], note: 'Three you do not own yet, picked at random' },
];

const BUNDLE_BY_ID = new Map(BUNDLES.map(b => [b.id, b]));

const BY_ID = new Map(ITEMS.map(i => [i.id, i]));

/** Everyone starts with these, so a new player is never markless. */
const FREE = ITEMS.filter(i => i.price === 0).map(i => i.id);

/** What a gift or bundle can contain: anything with a price. */
const GIFTABLE = ITEMS.filter(i => i.price > 0).map(i => i.id);

module.exports = { ITEMS, BY_ID, FREE, GIFTABLE, BUNDLES, BUNDLE_BY_ID };

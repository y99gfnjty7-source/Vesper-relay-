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
  // skins: the image ships inside the mod, so only the short name ever travels
  { id: 'skin_vesper',   kind: 'skin',   value: 'vesper',   name: 'Vesper', price: 0 },
  { id: 'skin_santa',    kind: 'skin',   value: 'santa',    name: 'Santa',  price: 120 },
  { id: 'skin_elf',      kind: 'skin',   value: 'elf',      name: 'Elf',    price: 120 },
  { id: 'skin_frost',    kind: 'skin',   value: 'frost',    name: 'Frost',  price: 180 },
  { id: 'skin_midnight', kind: 'skin',   value: 'midnight', name: 'Night',  price: 180 },
  { id: 'skin_ember',    kind: 'skin',   value: 'ember',    name: 'Ember',  price: 220 },
  // capes: vanilla cape geometry, so only the image ships and only its name travels
  { id: 'cape_vesper',   kind: 'cape',   value: 'vesper',   name: 'Vesper', price: 0 },
  { id: 'cape_snow',     kind: 'cape',   value: 'snow',     name: 'Snow',   price: 100 },
  { id: 'cape_candy',    kind: 'cape',   value: 'candy',    name: 'Candy',  price: 140 },
  { id: 'cape_night',    kind: 'cape',   value: 'night',    name: 'Night',  price: 190 },
  { id: 'cape_ember',    kind: 'cape',   value: 'ember',    name: 'Ember',  price: 240 },
  // worn pieces: the shape and its texture both ship in the mod, so only the name travels
  { id: 'hat_beanie',    kind: 'hat',  value: 'beanie',    name: 'Beanie',     price: 0 },
  { id: 'hat_santa',     kind: 'hat',  value: 'santa_hat', name: 'Santa',      price: 140 },
  { id: 'hat_antlers',   kind: 'hat',  value: 'antlers',   name: 'Antlers',    price: 180 },
  { id: 'hat_crown',     kind: 'hat',  value: 'crown',     name: 'Crown',      price: 260 },
  { id: 'pack_backpack', kind: 'pack', value: 'backpack',  name: 'Pack',       price: 160 },
  { id: 'pack_present',  kind: 'pack', value: 'present',   name: 'Present',    price: 200 },
  { id: 'pet_snowman',   kind: 'pet',  value: 'snowman',   name: 'Snowman',    price: 280 },
  { id: 'pet_penguin',   kind: 'pet',  value: 'penguin',   name: 'Penguin',    price: 320 },
  { id: 'pet_kitten',    kind: 'pet',  value: 'kitten',    name: 'Kitten',     price: 360 },
  // particles: nobody starts with one, so the default is a player with none
  { id: 'par_snow',  kind: 'particle', value: 'snow',  name: 'Snow',  price: 90 },
  { id: 'par_spark', kind: 'particle', value: 'spark', name: 'Spark', price: 120 },
  { id: 'par_flame', kind: 'particle', value: 'flame', name: 'Flame', price: 160 },
  { id: 'par_soul',  kind: 'particle', value: 'soul',  name: 'Soul',  price: 190 },
  { id: 'par_heart', kind: 'particle', value: 'heart', name: 'Heart', price: 210 },
  { id: 'par_note',  kind: 'particle', value: 'note',  name: 'Note',  price: 210 },
  { id: 'par_magic', kind: 'particle', value: 'magic', name: 'Magic', price: 240 },
  { id: 'par_petal', kind: 'particle', value: 'petal', name: 'Petal', price: 260 },
  // Level rewards. A negative price means not for sale: buy() already refuses anything
  // priced at or below zero, FREE only picks up zero, and GIFTABLE only picks up above it,
  // so these three rules keep them out of the shop without a special case anywhere.
  { id: 'mark_bolt',      kind: 'mark',     value: '\u26A1',    name: 'Bolt',      price: -1 },
  { id: 'col_aurora',     kind: 'colour',   value: '66F0C0',     name: 'Aurora',    price: -1 },
  { id: 'cape_champion',  kind: 'cape',     value: 'champion',   name: 'Champion',  price: -1 },
  { id: 'par_aurora',     kind: 'particle', value: 'aurora',     name: 'Aurora',    price: -1 },
  { id: 'hat_halo',       kind: 'hat',      value: 'halo',       name: 'Halo',      price: -1 },
  { id: 'skin_prestige',  kind: 'skin',     value: 'prestige',   name: 'Prestige',  price: -1 },
  { id: 'pet_sprite',     kind: 'pet',      value: 'sprite',     name: 'Sprite',    price: -1 },
  { id: 'cape_ascendant', kind: 'cape',     value: 'ascendant',  name: 'Ascend',    price: -1 },

  // emotes: two free, so everybody has something to play from the start
  { id: 'emote_wave',     kind: 'emote',  value: 'wave',     name: 'Wave',    price: 0 },
  { id: 'emote_sit',      kind: 'emote',  value: 'sit',      name: 'Sit',     price: 0 },
  { id: 'emote_clap',     kind: 'emote',  value: 'clap',     name: 'Clap',    price: 70 },
  { id: 'emote_point',    kind: 'emote',  value: 'point',    name: 'Point',   price: 70 },
  { id: 'emote_bow',      kind: 'emote',  value: 'bow',      name: 'Bow',     price: 110 },
  { id: 'emote_facepalm', kind: 'emote',  value: 'facepalm', name: 'Palm',    price: 130 },
  { id: 'emote_cheer',    kind: 'emote',  value: 'cheer',    name: 'Cheer',   price: 160 },
  { id: 'emote_dance',    kind: 'emote',  value: 'dance',    name: 'Dance',   price: 220 },

  { id: 'mark_heart',  kind: 'mark', value: '\u2665', name: 'Heart', price: 60 },
  { id: 'mark_spade',  kind: 'mark', value: '\u2660', name: 'Spade', price: 90 },
  { id: 'mark_note',   kind: 'mark', value: '\u266A', name: 'Note',  price: 110 },
  { id: 'mark_sun',    kind: 'mark', value: '\u263C', name: 'Sun',   price: 160 },
  { id: 'mark_omega',  kind: 'mark', value: '\u03A9', name: 'Omega', price: 220 },

  { id: 'col_lime',    kind: 'colour', value: 'A8F052', name: 'Lime',    price: 60 },
  { id: 'col_coral',   kind: 'colour', value: 'FF8A6A', name: 'Coral',   price: 90 },
  { id: 'col_violet',  kind: 'colour', value: '8A5CFF', name: 'Violet',  price: 120 },
  { id: 'col_teal',    kind: 'colour', value: '3FD6C8', name: 'Teal',    price: 150 },
  { id: 'col_crimson', kind: 'colour', value: 'E0203A', name: 'Crimson', price: 180 },

  { id: 'cape_stripe', kind: 'cape', value: 'stripe', name: 'Stripe', price: 130 },
  { id: 'cape_void',   kind: 'cape', value: 'void',   name: 'Void',   price: 210 },

  { id: 'par_cloud',   kind: 'particle', value: 'cloud', name: 'Cloud', price: 80 },
  { id: 'par_glow',    kind: 'particle', value: 'glow',  name: 'Glow',  price: 170 },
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


/**
 * The December calendar, a named gift for every door rather than a random pick.
 *
 * A door whose gift is a cosmetic you already own pays its coin value instead, so a door is
 * never wasted. Day 24 is the finale.
 */
const CALENDAR = {
  1:  { coins: 25,  name: 'A handful of coins' },
  2:  { item: 'mark_dot', coins: 30, name: 'The Dot mark' },
  3:  { coins: 40,  name: 'Three gold coins' },
  4:  { item: 'col_green', coins: 50, name: 'Green, for the tree' },
  5:  { coins: 35,  name: 'A small purse' },
  6:  { item: 'mark_star', coins: 50, name: 'The Star for the top' },
  7:  { coins: 45,  name: 'A week in, have some more' },
  8:  { item: 'col_rose', coins: 80, name: 'Rose' },
  9:  { coins: 50,  name: 'Nine coins and a bit' },
  10: { item: 'col_gold', coins: 80, name: 'Gold' },
  11: { coins: 55,  name: 'Almost halfway' },
  12: { item: 'mark_sparkle', coins: 100, name: 'Sparkle' },
  13: { coins: 60,  name: 'Halfway there' },
  14: { item: 'col_white', coins: 120, name: 'Fresh snow' },
  15: { coins: 70,  name: 'A fat purse' },
  16: { item: 'mark_floret', coins: 150, name: 'Floret' },
  17: { coins: 75,  name: 'A week to go' },
  18: { item: 'col_cyan', coins: 150, name: 'Cyan' },
  19: { coins: 80,  name: 'Nineteen' },
  20: { item: 'mark_orb', coins: 150, name: 'Orb' },
  21: { coins: 90,  name: 'The last stretch' },
  22: { item: 'col_ember', coins: 200, name: 'Ember' },
  23: { item: 'col_frost', coins: 200, name: 'Frost, for the eve' },
  24: { item: 'mark_v', coins: 250, name: 'The Vesper V', finale: true },
};

const BUNDLE_BY_ID = new Map(BUNDLES.map(b => [b.id, b]));

const BY_ID = new Map(ITEMS.map(i => [i.id, i]));

/** Everyone starts with these, so a new player is never markless. */
const FREE = ITEMS.filter(i => i.price === 0).map(i => i.id);

/** What a gift or bundle can contain: anything with a price. */
const GIFTABLE = ITEMS.filter(i => i.price > 0).map(i => i.id);

module.exports = { ITEMS, BY_ID, FREE, GIFTABLE, BUNDLES, BUNDLE_BY_ID, CALENDAR };

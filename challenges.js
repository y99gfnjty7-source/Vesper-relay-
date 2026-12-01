'use strict';
/**
 * Challenges and levels.
 *
 * Everything a challenge counts is something the service saw for itself: minutes credited
 * from the gaps between verified check-ins, coins spent in its own shop, gifts it moved
 * between wallets. Nothing is reported by the client, so there is nothing a modified client
 * can inflate. That rules out things like "place 50 crystals", which would be nicer, but a
 * challenge nobody can cheat is worth more than a challenge nobody can trust.
 */

/** Periods a challenge can run over, and how a date turns into a key for each. */
function dayKey(d) {
  return d.toISOString().slice(0, 10);                    // 2026-12-01
}

function monthKey(d) {
  return d.toISOString().slice(0, 7);                     // 2026-12
}

/** ISO-ish week: the Monday that starts the week, which sorts and compares cleanly. */
function weekKey(d) {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7;                    // Monday = 0
  t.setUTCDate(t.getUTCDate() - dow);
  return 'W' + dayKey(t);
}

function keysFor(now = new Date()) {
  return { daily: dayKey(now), weekly: weekKey(now), monthly: monthKey(now) };
}

/** The Monday and Sunday of the week a date falls in, as plain day keys. */
function weekSpan(now = new Date()) {
  const t = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const dow = (t.getUTCDay() + 6) % 7;
  t.setUTCDate(t.getUTCDate() - dow);
  const start = dayKey(t);
  t.setUTCDate(t.getUTCDate() + 6);
  return { start, end: dayKey(t) };
}

/**
 * The challenges themselves.
 *
 * stat "days" is counted differently from the rest: it is the number of separate days the
 * player was seen inside the period, rather than a running total.
 */
const CHALLENGES = [
  // --- daily. Time is counted in seconds, because a check-in credits a few seconds at a
  // time and anything coarser would round every one of them away to nothing.
  { id: 'd_warm',   scope: 'daily',   stat: 'seconds', goal: 900,   xp: 30,  unit: 'time',
    name: 'Warm up',         note: 'Play for 15 minutes' },
  { id: 'd_stay',   scope: 'daily',   stat: 'seconds', goal: 2700,  xp: 50,  unit: 'time',
    name: 'Stay a while',    note: 'Play for 45 minutes' },
  { id: 'd_shop',   scope: 'daily',   stat: 'spent',   goal: 50,    xp: 25,  unit: 'coins',
    name: 'Window shopping', note: 'Spend 50 coins' },

  // --- weekly
  { id: 'w_days',   scope: 'weekly',  stat: 'days',    goal: 4,     xp: 120, unit: 'days',
    name: 'Regular',         note: 'Play on 4 separate days' },
  { id: 'w_hours',  scope: 'weekly',  stat: 'seconds', goal: 10800, xp: 100, unit: 'time',
    name: 'Three hours',     note: 'Play for 3 hours' },
  { id: 'w_gift',   scope: 'weekly',  stat: 'gifted',  goal: 100,   xp: 90,  unit: 'coins',
    name: 'Generous',        note: 'Give away 100 coins' },

  // --- monthly
  { id: 'm_days',   scope: 'monthly', stat: 'days',    goal: 15,    xp: 400, unit: 'days',
    name: 'Dedicated',       note: 'Play on 15 separate days' },
  { id: 'm_hours',  scope: 'monthly', stat: 'seconds', goal: 43200, xp: 350, unit: 'time',
    name: 'Marathon',        note: 'Play for 12 hours' },
  { id: 'm_buy',    scope: 'monthly', stat: 'bought',  goal: 5,     xp: 300, unit: 'count',
    name: 'Collector',       note: 'Buy 5 things' },
];

const BY_ID = new Map(CHALLENGES.map(c => [c.id, c]));

/**
 * Experience needed to have reached a level: 50 x L x (L-1).
 *
 * Each level costs 100 more than the one before, which keeps early levels quick and later
 * ones worth something without ever becoming unreachable.
 */
function xpForLevel(level) {
  return 50 * level * (level - 1);
}

function levelFor(xp) {
  // the inverse of the above, floored, and never below 1
  const l = Math.floor((1 + Math.sqrt(1 + (4 * Math.max(0, xp)) / 50)) / 2);
  return Math.max(1, l);
}

/** What a level is worth: cosmetics that are not in the shop at any price. */
const LEVEL_REWARDS = [
  { level: 3,  item: 'mark_bolt' },
  { level: 6,  item: 'col_aurora' },
  { level: 10, item: 'cape_champion' },
  { level: 15, item: 'par_aurora' },
  { level: 20, item: 'hat_halo' },
  { level: 26, item: 'skin_prestige' },
  { level: 33, item: 'pet_sprite' },
  { level: 40, item: 'cape_ascendant' },
];

module.exports = {
  CHALLENGES, BY_ID, LEVEL_REWARDS,
  keysFor, weekSpan, dayKey, weekKey, monthKey,
  xpForLevel, levelFor,
};

'use strict';
/**
 * Coins: 10 per hour of verified play with Vesper.
 *
 * Time is only credited from the relay's own observation of a player announcing, and every
 * announce has already been proven against Mojang's session server. A client cannot claim a
 * balance, claim time, or fast-forward: it has to actually be online and authenticated, and
 * each announce credits at most the real gap since the previous one.
 *
 * Needs DATABASE_URL. Without it the relay still works and coins are simply off, which is
 * what happens on a fresh deploy before a database is attached.
 */
const cat = require('./catalogue');

const COINS_PER_HOUR = 10;
const SECONDS_PER_COIN = 3600 / COINS_PER_HOUR; // 360

let pool = null;
let state = 'off (no DATABASE_URL)';

/**
 * Describes the connection string without ever revealing the password, so a bad value can be
 * diagnosed from /health instead of guessed at.
 */
function describe(raw) {
  if (!raw) return 'empty';
  const trimmed = raw.trim();
  const notes = [];
  if (trimmed !== raw) notes.push('had surrounding whitespace');
  if (/\s/.test(trimmed)) notes.push('contains a space or newline inside it');
  if (!/^postgres(ql)?:\/\//.test(trimmed)) {
    notes.push('does not start with postgresql://');
    return notes.join('; ');
  }
  try {
    const u = new URL(trimmed);
    notes.push('host=' + (u.hostname || '(none)'));
    notes.push('port=' + (u.port || 'default'));
    notes.push('db=' + (u.pathname.replace('/', '') || '(none)'));
    notes.push('user=' + (u.username || '(none)'));
    notes.push(u.password ? 'password present' : 'NO PASSWORD');
  } catch (e) {
    notes.push('is not a valid URL');
  }
  return notes.join('; ');
}

async function init() {
  const raw = process.env.DATABASE_URL;
  const url = raw ? raw.trim() : raw;   // a stray newline from a copy-paste is survivable
  if (!url) return;
  let Pool;
  try {
    ({ Pool } = require('pg'));
  } catch (e) {
    state = 'off (pg not installed)';
    return;
  }
  try {
    pool = new Pool({
      connectionString: url,
      ssl: url.includes('localhost') ? false : { rejectUnauthorized: false },
      max: 4,
      idleTimeoutMillis: 30_000,
    });
    await pool.query(`
      CREATE TABLE IF NOT EXISTS wallets (
        uuid         CHAR(32) PRIMARY KEY,
        play_seconds BIGINT      NOT NULL DEFAULT 0,
        spent        BIGINT      NOT NULL DEFAULT 0,
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(`ALTER TABLE wallets ADD COLUMN IF NOT EXISTS spent BIGINT NOT NULL DEFAULT 0`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS owned (
        uuid        CHAR(32)    NOT NULL,
        item_id     TEXT        NOT NULL,
        obtained_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (uuid, item_id)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS stats (
        uuid   CHAR(32) NOT NULL,
        stat   TEXT     NOT NULL,
        period TEXT     NOT NULL,
        value  BIGINT   NOT NULL DEFAULT 0,
        PRIMARY KEY (uuid, stat, period)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS done (
        uuid      CHAR(32)    NOT NULL,
        challenge TEXT        NOT NULL,
        period    TEXT        NOT NULL,
        at        TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (uuid, challenge, period)
      )`);
    await pool.query(`ALTER TABLE wallets ADD COLUMN IF NOT EXISTS xp BIGINT NOT NULL DEFAULT 0`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS notices (
        id         BIGSERIAL   PRIMARY KEY,
        uuid       CHAR(32)    NOT NULL,
        text       TEXT        NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS notices_uuid ON notices (uuid)`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gifts (
        uuid       CHAR(32)    NOT NULL,
        gift       TEXT        NOT NULL,
        coins      BIGINT      NOT NULL DEFAULT 0,
        claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (uuid, gift)
      )`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS claims (
        uuid       CHAR(32)    NOT NULL,
        day        INT         NOT NULL,
        item_id    TEXT        NOT NULL,
        claimed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        PRIMARY KEY (uuid, day)
      )`);
    state = 'on';
  } catch (e) {
    pool = null;
    state = 'off (' + (e.code || e.message) + ') [' + describe(raw) + ']';
  }
}

const earnedFrom = seconds => Math.floor(Number(seconds) / SECONDS_PER_COIN);

/** Adds credited seconds and returns the balance. Never throws; coins must not break the relay. */
async function award(uuid, seconds) {
  if (!pool) return { coins: 0, playSeconds: 0 };
  const add = Math.max(0, Math.min(Number(seconds) || 0, 120));
  try {
    const { rows } = await pool.query(
      `INSERT INTO wallets (uuid, play_seconds, updated_at)
            VALUES ($1, $2, now())
       ON CONFLICT (uuid) DO UPDATE
            SET play_seconds = wallets.play_seconds + EXCLUDED.play_seconds,
                updated_at   = now()
         RETURNING play_seconds, spent`,
      [uuid, add]);
    const secs = Number(rows[0].play_seconds);
    const spent = Number(rows[0].spent);
    // the same seconds the wallet was paid for, so time challenges and coins never disagree
    if (add > 0) { try { await bump(pool, uuid, 'seconds', add); } catch (e) {} }
    try { await markActive(pool, uuid); } catch (e) {}
    return { coins: earnedFrom(secs) - spent, playSeconds: secs, spent };
  } catch (e) {
    return { coins: 0, playSeconds: 0, spent: 0 };
  }
}

async function read(uuid) {
  if (!pool) return { coins: 0, playSeconds: 0 };
  try {
    const { rows } = await pool.query('SELECT play_seconds, spent FROM wallets WHERE uuid = $1', [uuid]);
    const secs = rows.length ? Number(rows[0].play_seconds) : 0;
    const spent = rows.length ? Number(rows[0].spent) : 0;
    return { coins: earnedFrom(secs) - spent, playSeconds: secs, spent };
  } catch (e) {
    return { coins: 0, playSeconds: 0, spent: 0 };
  }
}

// ---------------- owning things ----------------

/** Item ids this player owns, including the free ones everybody starts with. */
async function owned(uuid) {
  if (!pool) return cat.FREE.slice();
  try {
    const { rows } = await pool.query('SELECT item_id FROM owned WHERE uuid = $1', [uuid]);
    const out = new Set(cat.FREE);
    for (const r of rows) out.add(r.item_id);
    return [...out];
  } catch (e) {
    return cat.FREE.slice();
  }
}

async function grant(uuid, itemId) {
  if (!pool || !cat.BY_ID.has(itemId)) return false;
  try {
    await pool.query(
      'INSERT INTO owned (uuid, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uuid, itemId]);
    return true;
  } catch (e) {
    return false;
  }
}

/**
 * Buys an item. The price and the balance are both read on the server, inside the same
 * transaction that moves the coins, so a client cannot talk its way into something it
 * cannot afford by sending a price.
 *
 * Ownership is decided under the wallet's row lock, not before it: two requests for the
 * same item arriving together must not both pass an "already owned?" check and both get
 * charged.
 */
async function buy(uuid, itemId) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const item = cat.BY_ID.get(itemId);
  if (!item) return { ok: false, reason: 'no such item' };
  if (item.price <= 0) return { ok: false, reason: 'already free' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Everything that decides whether coins move happens after this lock. Checking ownership
    // before it let two requests for the same item both pass the check and both get charged.
    await client.query('INSERT INTO wallets (uuid) VALUES ($1) ON CONFLICT DO NOTHING', [uuid]);
    const { rows } = await client.query(
      'SELECT play_seconds, spent FROM wallets WHERE uuid = $1 FOR UPDATE', [uuid]);
    const secs = rows.length ? Number(rows[0].play_seconds) : 0;
    const spent = rows.length ? Number(rows[0].spent) : 0;
    const balance = earnedFrom(secs) - spent;

    // Claiming the row is the ownership test: owned is keyed on (uuid, item_id), so a second
    // buy of the same item inserts nothing and is refused instead of charged.
    const claim = await client.query(
      'INSERT INTO owned (uuid, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uuid, itemId]);
    if (claim.rowCount === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'already owned' };
    }
    if (balance < item.price) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not enough coins', coins: balance, price: item.price };
    }
    await client.query('UPDATE wallets SET spent = spent + $2 WHERE uuid = $1', [uuid, item.price]);
    await bump(client, uuid, 'spent', item.price);
    await bump(client, uuid, 'bought', 1);
    await client.query('COMMIT');
    return { ok: true, itemId, coins: balance - item.price };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

/**
 * Buys a bundle. Same rules as a single item: the price and the balance are read on the
 * server inside the transaction, under the wallet's row lock. Items you already own are
 * skipped rather than charged twice,
 * and a bundle that would give you nothing is refused before any coins move.
 */
async function buyBundle(uuid, bundleId) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const bundle = cat.BUNDLE_BY_ID.get(bundleId);
  if (!bundle) return { ok: false, reason: 'no such bundle' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Lock the wallet before reading what is already owned, for the same reason as buy():
    // two bundle buys that overlap must not both decide the same items are still missing.
    await client.query('INSERT INTO wallets (uuid) VALUES ($1) ON CONFLICT DO NOTHING', [uuid]);
    const walletRow = await client.query(
      'SELECT play_seconds, spent FROM wallets WHERE uuid = $1 FOR UPDATE', [uuid]);
    const have = new Set((await client.query('SELECT item_id FROM owned WHERE uuid = $1', [uuid]))
      .rows.map(r => r.item_id).concat(cat.FREE));

    let give;
    if (bundle.random) {
      const left = cat.GIFTABLE.filter(id => !have.has(id));
      give = [];
      for (let i = 0; i < bundle.random && left.length; i++) {
        give.push(left.splice(Math.floor(Math.random() * left.length), 1)[0]);
      }
    } else {
      give = bundle.contents.filter(id => !have.has(id));
    }
    if (!give.length) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'you already own everything in it' };
    }

    const rows = walletRow.rows;
    const secs = rows.length ? Number(rows[0].play_seconds) : 0;
    const spent = rows.length ? Number(rows[0].spent) : 0;
    const balance = earnedFrom(secs) - spent;
    if (balance < bundle.price) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not enough coins', coins: balance, price: bundle.price };
    }

    // Only count what this transaction actually inserted, so an overlapping bundle buy that
    // already granted an item cannot make us charge for it a second time.
    const got = [];
    for (const id of give) {
      const ins = await client.query(
        'INSERT INTO owned (uuid, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [uuid, id]);
      if (ins.rowCount > 0) got.push(id);
    }
    if (!got.length) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'you already own everything in it' };
    }
    await client.query('UPDATE wallets SET spent = spent + $2 WHERE uuid = $1', [uuid, bundle.price]);
    await bump(client, uuid, 'spent', bundle.price);
    await bump(client, uuid, 'bought', 1);
    await client.query('COMMIT');
    return { ok: true, bundleId, got, coins: balance - bundle.price };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

// ---------------- the December calendar ----------------

/** Which day of the calendar it is, or 0 outside December. */
function calendarDay(now = new Date()) {
  return now.getUTCMonth() === 11 ? now.getUTCDate() : 0;
}

/**
 * Opens today's door. One per player per day, and the gift is chosen and recorded on the
 * server, so re-sending the request cannot roll again. The (uuid, day) primary key on
 * claims is what makes a second claim fail rather than hand out a second gift.
 */
async function claimDay(uuid) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const day = calendarDay();
  if (day === 0) return { ok: false, reason: 'the calendar runs through December' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const already = await client.query(
      'SELECT item_id FROM claims WHERE uuid = $1 AND day = $2', [uuid, day]);
    if (already.rows.length) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'already opened today', day, itemId: already.rows[0].item_id };
    }

    const have = new Set((await client.query('SELECT item_id FROM owned WHERE uuid = $1', [uuid]))
      .rows.map(r => r.item_id).concat(cat.FREE));

    // Each door has a named gift. If its cosmetic is already yours the door pays its coin
    // value instead, so no door is ever wasted on something you have.
    const gift = cat.CALENDAR[day] || { coins: 25, name: 'A handful of coins' };
    let itemId = null;
    let bonus = 0;
    if (gift.item && !have.has(gift.item)) {
      itemId = gift.item;
      await client.query('INSERT INTO owned (uuid, item_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [uuid, itemId]);
    } else {
      bonus = gift.coins || 25;
      await client.query(`INSERT INTO wallets (uuid, play_seconds, spent)
                               VALUES ($1, 0, $2)
                          ON CONFLICT (uuid) DO UPDATE SET spent = wallets.spent - $3`,
        [uuid, -bonus, bonus]);
    }
    await client.query('INSERT INTO claims (uuid, day, item_id) VALUES ($1, $2, $3)',
      [uuid, day, itemId || ('coins_' + bonus)]);
    await client.query('COMMIT');
    const days = await claimedDays(uuid);
    return {
      ok: true, day, itemId, bonus,
      giftName: gift.name,
      finale: Boolean(gift.finale),
      openedCount: days.length,
      complete: days.length >= 24,
    };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

/** Days already opened this December. */
async function claimedDays(uuid) {
  if (!pool) return [];
  try {
    const { rows } = await pool.query('SELECT day FROM claims WHERE uuid = $1 ORDER BY day', [uuid]);
    return rows.map(r => r.day);
  } catch (e) {
    return [];
  }
}

const status = () => state;

/**
 * Takes coins for something that is not an item you keep, such as borrowing a player's skin.
 *
 * The balance is read on the server, inside the transaction, under the wallet's row lock, so
 * two requests arriving together cannot both spend the same coins.
 */
async function spend(uuid, amount, what) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const cost = Math.floor(Number(amount) || 0);
  if (cost <= 0) return { ok: false, reason: 'nothing to pay' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO wallets (uuid) VALUES ($1) ON CONFLICT DO NOTHING', [uuid]);
    const { rows } = await client.query(
      'SELECT play_seconds, spent FROM wallets WHERE uuid = $1 FOR UPDATE', [uuid]);
    const secs = rows.length ? Number(rows[0].play_seconds) : 0;
    const spent = rows.length ? Number(rows[0].spent) : 0;
    const balance = earnedFrom(secs) - spent;
    if (balance < cost) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not enough coins', coins: balance, price: cost };
    }
    await client.query('UPDATE wallets SET spent = spent + $2 WHERE uuid = $1', [uuid, cost]);
    await client.query('COMMIT');
    return { ok: true, what: what || 'spend', price: cost, coins: balance - cost };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

/** Coins the Secret Santa hands out, once each. */
const SECRET_SANTA = 30;

/**
 * Secret Santa: thirty coins, once per player, ever.
 *
 * Claiming the row in gifts is the test, exactly as buying claims a row in owned: a second
 * request inserts nothing and is refused instead of paying out twice.
 */
async function secretSanta(uuid) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claim = await client.query(
      `INSERT INTO gifts (uuid, gift, coins) VALUES ($1, 'secret_santa', $2)
       ON CONFLICT DO NOTHING`, [uuid, SECRET_SANTA]);
    if (claim.rowCount === 0) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'already found', bonus: 0 };
    }
    // the calendar credits coins the same way: spent goes down, so the balance goes up
    await client.query(`INSERT INTO wallets (uuid, play_seconds, spent)
                             VALUES ($1, 0, $2)
                        ON CONFLICT (uuid) DO UPDATE SET spent = wallets.spent - $3`,
      [uuid, -SECRET_SANTA, SECRET_SANTA]);
    await client.query('COMMIT');
    const now = await read(uuid);
    return { ok: true, bonus: SECRET_SANTA, coins: now.coins };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

/** Whether this player has already found the Secret Santa. */
async function santaFound(uuid) {
  if (!pool) return false;
  try {
    const { rows } = await pool.query(
      `SELECT 1 FROM gifts WHERE uuid = $1 AND gift = 'secret_santa'`, [uuid]);
    return rows.length > 0;
  } catch (e) {
    return false;
  }
}

/** Smallest and largest gift, so a slip of the keyboard cannot empty a wallet. */
const SEND_MIN = 1;
const SEND_MAX = 5000;

/**
 * Moves coins from one player to another.
 *
 * Both wallets are locked in the same order, lowest uuid first, so two people gifting each
 * other at the same moment queue up instead of deadlocking. The balance is read inside that
 * lock, so a wallet cannot be spent twice over.
 */
async function send(fromUuid, toUuid, amount, fromName) {
  if (!pool) return { ok: false, reason: 'coins are off' };
  const value = Math.floor(Number(amount) || 0);
  if (!Number.isFinite(value) || value < SEND_MIN) return { ok: false, reason: 'too small' };
  if (value > SEND_MAX) return { ok: false, reason: 'too large', max: SEND_MAX };
  if (fromUuid === toUuid) return { ok: false, reason: 'that is you' };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      'INSERT INTO wallets (uuid) VALUES ($1), ($2) ON CONFLICT DO NOTHING', [fromUuid, toUuid]);
    // locking in uuid order is what stops two people gifting each other from deadlocking
    const { rows } = await client.query(
      `SELECT uuid, play_seconds, spent FROM wallets
        WHERE uuid = ANY($1) ORDER BY uuid FOR UPDATE`, [[fromUuid, toUuid]]);
    const mine = rows.find(r => r.uuid.trim() === fromUuid);
    const balance = mine ? earnedFrom(mine.play_seconds) - Number(mine.spent) : 0;
    if (balance < value) {
      await client.query('ROLLBACK');
      return { ok: false, reason: 'not enough coins', coins: balance, price: value };
    }
    await client.query('UPDATE wallets SET spent = spent + $2 WHERE uuid = $1', [fromUuid, value]);
    await client.query('UPDATE wallets SET spent = spent - $2 WHERE uuid = $1', [toUuid, value]);
    // written inside the same transaction, so a note can never exist for coins that did not
    // move, and coins never move without one
    const who = typeof fromName === 'string' && /^[A-Za-z0-9_]{1,16}$/.test(fromName)
      ? fromName : 'Someone';
    await client.query('INSERT INTO notices (uuid, text) VALUES ($1, $2)',
      [toUuid, who + ' paid you ' + value + ' coins']);
    await bump(client, fromUuid, 'gifted', value);
    await client.query('COMMIT');
    return { ok: true, sent: value, coins: balance - value };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return { ok: false, reason: 'failed' };
  } finally {
    client.release();
  }
}

/**
 * Coins handed to the people who run Vesper, once each.
 *
 * Keyed on the Minecraft name, which the service has already checked with Mojang before this
 * runs, so nobody can claim it by saying they are somebody else. The grant is then recorded
 * against the uuid, so it pays once even if a name later changes hands.
 *
 * VESPER_OWNER_GRANTS overrides it without a deploy, as "name:amount,name:amount".
 */
function ownerGrants() {
  const raw = (process.env.VESPER_OWNER_GRANTS || '').trim();
  if (!raw) return { dogers142: 10000, doger142: 10000 };
  const out = {};
  for (const pair of raw.split(',')) {
    const [name, amount] = pair.split(':');
    const n = Math.floor(Number(amount));
    if (name && Number.isFinite(n) && n > 0) out[name.trim().toLowerCase()] = n;
  }
  return out;
}

/** Pays an owner their coins the first time they are seen. Silent for everybody else. */
async function ownerGrant(uuid, username) {
  if (!pool || typeof username !== 'string') return null;
  const amount = ownerGrants()[username.toLowerCase()];
  if (!amount) return null;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claim = await client.query(
      `INSERT INTO gifts (uuid, gift, coins) VALUES ($1, 'owner_grant', $2)
       ON CONFLICT DO NOTHING`, [uuid, amount]);
    if (claim.rowCount === 0) { await client.query('ROLLBACK'); return null; }
    await client.query(`INSERT INTO wallets (uuid, play_seconds, spent)
                             VALUES ($1, 0, $2)
                        ON CONFLICT (uuid) DO UPDATE SET spent = wallets.spent - $3`,
      [uuid, -amount, amount]);
    await client.query('COMMIT');
    return amount;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch (ignored) {}
    return null;
  } finally {
    client.release();
  }
}

/** The oldest few notes waiting for a player, removed as they are handed over. */
async function takeNotices(uuid, limit = 5) {
  if (!pool) return [];
  try {
    // delete...returning is what makes this safe to call from two sessions at once: a row
    // can only be deleted by one of them, so a note is never shown twice
    const { rows } = await pool.query(
      `DELETE FROM notices WHERE id IN (
         SELECT id FROM notices WHERE uuid = $1 ORDER BY id LIMIT $2
       ) RETURNING text`, [uuid, limit]);
    return rows.map(r => r.text);
  } catch (e) {
    return [];
  }
}

module.exports = {
  init, award, read, status, COINS_PER_HOUR,
  owned, grant, buy, buyBundle, claimDay, claimedDays, calendarDay,
  spend, secretSanta, santaFound, SECRET_SANTA,
  send, SEND_MIN, SEND_MAX, ownerGrant, ownerGrants, takeNotices,
};

// ---------------- challenges and levels ----------------

const ch = require('./challenges.js');

/**
 * Adds to a counter in every period that covers right now.
 *
 * One statement for all three, so a crash cannot leave the daily total ahead of the monthly
 * one. The daily "active" row is set rather than added to, because it answers "was this
 * player here today", not "how many times did they check in".
 */
async function bump(client, uuid, stat, amount, now = new Date()) {
  const n = Math.floor(Number(amount) || 0);
  if (n <= 0) return;
  const k = ch.keysFor(now);
  await client.query(
    `INSERT INTO stats (uuid, stat, period, value)
          VALUES ($1,$2,$3,$5), ($1,$2,$4,$5), ($1,$2,$6,$5)
     ON CONFLICT (uuid, stat, period) DO UPDATE SET value = stats.value + EXCLUDED.value`,
    [uuid, stat, k.daily, k.weekly, n, k.monthly]);
}

/** Marks today as a day this player was around, at most once. */
async function markActive(client, uuid, now = new Date()) {
  await client.query(
    `INSERT INTO stats (uuid, stat, period, value) VALUES ($1,'active',$2,1)
     ON CONFLICT (uuid, stat, period) DO NOTHING`, [uuid, ch.dayKey(now)]);
}

/** How far along every challenge is, for one player, right now. */
async function progress(uuid, now = new Date()) {
  if (!pool) return { level: 1, xp: 0, challenges: [] };
  const k = ch.keysFor(now);
  const span = ch.weekSpan(now);
  const month = ch.monthKey(now);

  const [vals, doneRows, wallet, dayRows] = await Promise.all([
    pool.query(`SELECT stat, period, value FROM stats
                 WHERE uuid = $1 AND period = ANY($2)`,
      [uuid, [k.daily, k.weekly, k.monthly]]),
    pool.query(`SELECT challenge FROM done WHERE uuid = $1 AND period = ANY($2)`,
      [uuid, [k.daily, k.weekly, k.monthly]]),
    pool.query('SELECT xp FROM wallets WHERE uuid = $1', [uuid]),
    // "days" is a count of separate active days, not a running total, so it is counted here
    pool.query(`SELECT
                  count(*) FILTER (WHERE period BETWEEN $2 AND $3)::int AS week,
                  count(*) FILTER (WHERE period LIKE $4)::int           AS month
                FROM stats WHERE uuid = $1 AND stat = 'active'`,
      [uuid, span.start, span.end, month + '%']),
  ]);

  const got = new Map();
  for (const r of vals.rows) got.set(r.stat + '|' + r.period, Number(r.value));
  const finished = new Set(doneRows.rows.map(r => r.challenge));
  const days = dayRows.rows[0] || { week: 0, month: 0 };
  const xp = wallet.rows.length ? Number(wallet.rows[0].xp) : 0;

  const out = ch.CHALLENGES.map(c => {
    const period = k[c.scope];
    let have;
    if (c.stat === 'days') have = c.scope === 'weekly' ? days.week : days.month;
    else have = got.get(c.stat + '|' + period) || 0;
    return {
      id: c.id, scope: c.scope, name: c.name, note: c.note,
      goal: c.goal, xp: c.xp, unit: c.unit,
      have: Math.min(have, c.goal),
      done: finished.has(c.id),
    };
  });

  const level = ch.levelFor(xp);
  return {
    level, xp,
    xpThisLevel: xp - ch.xpForLevel(level),
    xpForNext: ch.xpForLevel(level + 1) - ch.xpForLevel(level),
    challenges: out,
  };
}

/**
 * Pays out anything newly finished, and anything a new level unlocks.
 *
 * Claiming the row in done is what makes the payout once-only: a second pass inserts nothing
 * and awards nothing, even if two of the player's sessions run this at the same moment.
 */
async function settle(uuid, now = new Date()) {
  if (!pool) return [];
  const state = await progress(uuid, now);
  const ready = state.challenges.filter(c => !c.done && c.have >= c.goal);
  const before = state.level;
  const notes = [];

  for (const c of ready) {
    const period = ch.keysFor(now)[c.scope];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const claim = await client.query(
        `INSERT INTO done (uuid, challenge, period) VALUES ($1,$2,$3)
         ON CONFLICT DO NOTHING`, [uuid, c.id, period]);
      if (claim.rowCount === 0) { await client.query('ROLLBACK'); continue; }
      await client.query('UPDATE wallets SET xp = xp + $2 WHERE uuid = $1', [uuid, c.xp]);
      await client.query('COMMIT');
      notes.push(c.name + ' done, +' + c.xp + ' XP');
    } catch (e) {
      try { await client.query('ROLLBACK'); } catch (ignored) {}
    } finally {
      client.release();
    }
  }

  const after = ch.levelFor((await progress(uuid, now)).xp);
  for (let lvl = before + 1; lvl <= after; lvl++) notes.push('Level ' + lvl + ' reached');

  // Every reward up to the level reached, not only the ones just crossed. Granting is
  // idempotent, so this costs nothing when there is nothing owing — and it means a player
  // who gained levels while this was not running, or whose grant failed once, still ends up
  // with what their level is worth instead of missing it for good.
  for (const reward of ch.LEVEL_REWARDS) {
    if (reward.level > after) continue;
    const won = await pool.query(
      `INSERT INTO owned (uuid, item_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
      [uuid, reward.item]);
    if (won.rowCount) {
      const item = cat.BY_ID.get(reward.item);
      notes.push('Unlocked ' + (item ? item.name : reward.item) + ', level ' + reward.level + ' only');
    }
  }

  for (const text of notes) {
    await pool.query('INSERT INTO notices (uuid, text) VALUES ($1,$2)', [uuid, text]);
  }
  return notes;
}

module.exports.bump = bump;
module.exports.markActive = markActive;
module.exports.progress = progress;
module.exports.settle = settle;
module.exports.challenges = ch;

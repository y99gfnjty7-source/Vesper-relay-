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
const COINS_PER_HOUR = 10;
const SECONDS_PER_COIN = 3600 / COINS_PER_HOUR; // 360

let pool = null;
let state = 'off (no DATABASE_URL)';

async function init() {
  const url = process.env.DATABASE_URL;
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
        updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      )`);
    state = 'on';
  } catch (e) {
    pool = null;
    state = 'off (' + e.code + ')';
  }
}

const coinsFrom = seconds => Math.floor(Number(seconds) / SECONDS_PER_COIN);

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
         RETURNING play_seconds`,
      [uuid, add]);
    const secs = Number(rows[0].play_seconds);
    return { coins: coinsFrom(secs), playSeconds: secs };
  } catch (e) {
    return { coins: 0, playSeconds: 0 };
  }
}

async function read(uuid) {
  if (!pool) return { coins: 0, playSeconds: 0 };
  try {
    const { rows } = await pool.query('SELECT play_seconds FROM wallets WHERE uuid = $1', [uuid]);
    const secs = rows.length ? Number(rows[0].play_seconds) : 0;
    return { coins: coinsFrom(secs), playSeconds: secs };
  } catch (e) {
    return { coins: 0, playSeconds: 0 };
  }
}

const status = () => state;

module.exports = { init, award, read, status, COINS_PER_HOUR };

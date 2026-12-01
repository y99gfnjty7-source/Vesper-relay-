'use strict';
/**
 * Vesper global relay.
 *
 * Lets Vesper users recognise each other on servers that do not run anything of ours.
 * Each client announces itself; the service groups clients by the server they are on and
 * hands each one the others in its group.
 *
 * What it stores, in memory only, for 90 seconds after the last announce:
 *   uuid            the player's Minecraft UUID, proven via Mojang, never taken on trust
 *   serverHash      SHA-256 of the lowercased server address, never the address itself
 *   cosmetics       the short cosmetic string the player chose
 * Nothing is written to disk. There is no log of who played where.
 *
 * Node 18+, no dependencies. Run: node server.js
 */
const http = require('http');
const https = require('https');
const crypto = require('crypto');
const coins = require('./coins');
const catalogue = require('./catalogue');
const VERSION = require('./package.json').version;

const PORT = Number(process.env.PORT || 8080);
const TTL_MS = 90_000;           // an entry disappears this long after its last announce
const SWEEP_MS = 30_000;
const MAX_COSMETIC = 64;
const MAX_PER_SERVER = 400;
const MAX_ENTRIES = 50_000;      // hard ceiling for the whole service
const RATE_PER_MIN = 20;         // announces per uuid per minute
const AWARD_GAP_MAX = 90;        // seconds; a longer gap means they were away, so nothing is earned

/** uuid -> {serverHash, cosmetics, seen} */
const players = new Map();
/** uuid -> {count, windowStart} */
const rate = new Map();

const now = () => Date.now();

function sweep() {
  const cutoff = now() - TTL_MS;
  for (const [uuid, e] of players) if (e.seen < cutoff) players.delete(uuid);
  const rcut = now() - 60_000;
  for (const [uuid, r] of rate) if (r.windowStart < rcut) rate.delete(uuid);
}
setInterval(sweep, SWEEP_MS).unref();

function rateLimited(uuid) {
  const r = rate.get(uuid);
  if (!r || now() - r.windowStart > 60_000) {
    rate.set(uuid, { count: 1, windowStart: now() });
    return false;
  }
  r.count += 1;
  return r.count > RATE_PER_MIN;
}

/**
 * Proves the caller owns the UUID, the same way a Minecraft server does: the client has
 * already called Mojang's joinServer with this serverId, so hasJoined returns its profile.
 * Without this anyone could claim any UUID.
 */
function verifyWithMojang(username, serverId) {
  return new Promise(resolve => {
    const url = 'https://sessionserver.mojang.com/session/minecraft/hasJoined'
      + '?username=' + encodeURIComponent(username)
      + '&serverId=' + encodeURIComponent(serverId);
    const req = https.get(url, { timeout: 5000 }, res => {
      if (res.statusCode !== 200) { res.resume(); return resolve(null); }
      let body = '';
      res.on('data', c => body += c);
      res.on('end', () => {
        try {
          const j = JSON.parse(body);
          resolve(j && j.id ? String(j.id).replace(/-/g, '').toLowerCase() : null);
        } catch { resolve(null); }
      });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
}

function readJson(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', c => {
      body += c;
      if (body.length > limit) { req.destroy(); reject(new Error('too large')); }
    });
    req.on('end', () => { try { resolve(JSON.parse(body)); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const send = (res, code, obj) => {
  const b = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'content-type': 'application/json', 'content-length': b.length });
  res.end(b);
};

/** The same proof announce uses: the caller must own the account it claims. */
async function verified(body) {
  const { username, serverId } = body || {};
  if (typeof username !== 'string' || typeof serverId !== 'string') return null;
  const uuid = await verifyWithMojang(username, serverId);
  if (!uuid || rateLimited(uuid)) return null;
  return uuid;
}

/**
 * Tidies a server address into something worth showing, or nothing.
 *
 * Lowercased, the default port dropped, and anything that is not a plausible hostname
 * refused outright, so a crafted value cannot put arbitrary text on everyone's screen.
 */
function cleanAddress(raw) {
  if (typeof raw !== 'string') return null;
  let a = raw.trim().toLowerCase().replace(/:25565$/, '');
  if (a.length < 3 || a.length > 48) return null;
  if (!/^[a-z0-9.-]+(:[0-9]{1,5})?$/.test(a)) return null;
  if (a === 'localhost' || a.startsWith('127.') || a.startsWith('192.168.')) return null;
  return a;
}

/**
 * How far back the servers list looks.
 *
 * Deliberately longer than TTL_MS. Ninety seconds is the right window for "who is standing
 * near me", because a roster that keeps ghosts in it is worse than one that is a little
 * short. It is the wrong window for "which servers are busy": with anything short of a huge
 * player base, counting only the last ninety seconds leaves the list empty nearly all the
 * time, which looks broken rather than quiet. Ten minutes is still recent enough to mean
 * something and is what the client says on screen.
 */
const SERVER_WINDOW_MS = 600_000;

/** uuid -> { name, seen }, kept apart from the roster so the two windows do not fight. */
const recentServers = new Map();

function notePlayerServer(uuid, serverName) {
  const cutoff = now() - SERVER_WINDOW_MS;
  for (const [id, e] of recentServers) if (e.seen < cutoff) recentServers.delete(id);
  if (!serverName) {
    // they turned the switch off, so stop counting them straight away rather than
    // leaving them in for another ten minutes
    recentServers.delete(uuid);
    return;
  }
  recentServers.set(uuid, { name: serverName, seen: now() });
}

/**
 * The servers with the most Vesper players seen in the last ten minutes.
 *
 * Counted per player rather than per check-in, so somebody announcing every four seconds
 * counts once. Only players whose client sends an address are counted, which is what makes
 * the switch in the client meaningful.
 */
function busiestServers(limit = 5) {
  const counts = new Map();
  const cutoff = now() - SERVER_WINDOW_MS;
  for (const e of recentServers.values()) {
    if (e.seen < cutoff) continue;
    counts.set(e.name, (counts.get(e.name) || 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([address, players]) => ({ address, players }));
}

/**
 * When each player's challenges were last worked out.
 *
 * Check-ins come every few seconds when a server is busy, and settling involves several
 * queries, so it is done at most twice a minute per player. Nothing is lost by waiting:
 * the counters are already recorded, settling only turns them into experience.
 */
const settled = new Map();
const SETTLE_EVERY = 30_000;

function dueToSettle(uuid) {
  const last = settled.get(uuid) || 0;
  if (Date.now() - last < SETTLE_EVERY) return false;
  settled.set(uuid, Date.now());
  return true;
}

/** What it costs to wear another player's skin, each time it is switched on. */
const BORROW_PRICE = 5;

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');

  if (req.method === 'GET' && url.pathname === '/health') {
    // version is here so a deploy can be confirmed from outside without guessing
    return send(res, 200, {
      ok: true, version: VERSION, tracked: players.size, coins: coins.status(),
    });
  }

  // read a balance without announcing; useful for a website or a bot later
  if (req.method === 'GET' && url.pathname === '/v1/coins') {
    const uuid = String(url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(uuid)) return send(res, 400, { error: 'bad uuid' });
    const wallet = await coins.read(uuid);
    return send(res, 200, { uuid, coins: wallet.coins, playSeconds: wallet.playSeconds });
  }

  // ---- announce: "I am this player, on this server, wearing this"
  if (req.method === 'POST' && url.pathname === '/v1/announce') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }

    const { username, serverId, serverHash } = body || {};
    // The address is optional and is how the busiest-servers list gets a name to show.
    // A client that has that switch off simply does not send it, and then it contributes
    // to no name. It is kept in the live player map, which expires, and is never written
    // to the database: the hash remains the only thing stored.
    const serverName = cleanAddress(body?.serverName);
    const cosmetics = String(body?.cosmetics ?? '').slice(0, MAX_COSMETIC);
    if (typeof username !== 'string' || typeof serverId !== 'string' || typeof serverHash !== 'string'
        || !/^[0-9a-f]{64}$/.test(serverHash)) {
      return send(res, 400, { error: 'bad request' });
    }
    if (players.size >= MAX_ENTRIES) return send(res, 503, { error: 'full' });

    const uuid = await verifyWithMojang(username, serverId);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    if (rateLimited(uuid)) return send(res, 429, { error: 'slow down' });

    // time credited is the gap since this player's last verified announce, capped so a
    // player who was away does not earn for the time they were gone
    const prev = players.get(uuid);
    let credited = 0;
    if (prev) {
      const gap = Math.round((now() - prev.seen) / 1000);
      if (gap > 0 && gap <= AWARD_GAP_MAX) credited = gap;
    }
    players.set(uuid, { serverHash, cosmetics, seen: now(), name: username, serverName });
    notePlayerServer(uuid, serverName);

    const out = [];
    for (const [id, e] of players) {
      if (e.serverHash !== serverHash || id === uuid) continue;
      out.push({ uuid: id, cosmetics: e.cosmetics });
      if (out.length >= MAX_PER_SERVER) break;
    }

    await coins.ownerGrant(uuid, username);
    const wallet = await coins.award(uuid, credited);
    if (dueToSettle(uuid)) {
      try { await coins.settle(uuid); } catch (e) { /* never let this break a check-in */ }
    }
    const progress = await coins.progress(uuid);
    const day = coins.calendarDay();
    const opened = day ? await coins.claimedDays(uuid) : [];
    return send(res, 200, {
      ttl: TTL_MS / 1000,
      players: out,
      coins: wallet.coins,
      playSeconds: wallet.playSeconds,
      owned: await coins.owned(uuid),
      day,
      opened,
      doorWaiting: day > 0 && !opened.includes(day),
      santaFound: await coins.santaFound(uuid),
      borrowPrice: BORROW_PRICE,
      level: progress.level,
      xp: progress.xp,
      xpThisLevel: progress.xpThisLevel,
      xpForNext: progress.xpForNext,
      challenges: progress.challenges,
      // read last, so anything settling just awarded is in this same reply
      servers: busiestServers(5),
      serverWindowMinutes: SERVER_WINDOW_MS / 60000,
      notices: await coins.takeNotices(uuid),
    });
  }

  // ---- forget me
  if (req.method === 'POST' && url.pathname === '/v1/leave') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = String(body?.uuid ?? '').replace(/-/g, '').toLowerCase();
    if (/^[0-9a-f]{32}$/.test(uuid)) { players.delete(uuid); recentServers.delete(uuid); }
    return send(res, 200, { ok: true });
  }

  // ---- what there is to own, so prices can change without a new jar
  if (req.method === 'GET' && url.pathname === '/v1/catalogue') {
    return send(res, 200, { items: catalogue.ITEMS, bundles: catalogue.BUNDLES });
  }

  // ---- spend coins
  if (req.method === 'POST' && url.pathname === '/v1/shop/buy') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    const result = await coins.buy(uuid, String(body.itemId || ''));
    return send(res, result.ok ? 200 : 400, { ...result, owned: await coins.owned(uuid) });
  }

  // ---- buy a bundle
  if (req.method === 'POST' && url.pathname === '/v1/shop/bundle') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    const result = await coins.buyBundle(uuid, String(body.bundleId || ''));
    return send(res, result.ok ? 200 : 400, { ...result, owned: await coins.owned(uuid) });
  }

  // ---- open today's door
  if (req.method === 'POST' && url.pathname === '/v1/calendar/claim') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    const result = await coins.claimDay(uuid);
    const wallet = await coins.read(uuid);
    return send(res, result.ok ? 200 : 400,
      { ...result, coins: wallet.coins, owned: await coins.owned(uuid) });
  }

  // ---- pay to wear a player's skin: five coins, every time it is switched on
  if (req.method === 'POST' && url.pathname === '/v1/skin/borrow') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    const result = await coins.spend(uuid, BORROW_PRICE, 'borrow skin');
    return send(res, result.ok ? 200 : 400, result);
  }

  // ---- the busiest servers right now
  if (req.method === 'GET' && url.pathname === '/v1/servers') {
    return send(res, 200, { servers: busiestServers(5), windowMinutes: SERVER_WINDOW_MS / 60000 });
  }

  // ---- read a player's challenges and level
  if (req.method === 'GET' && url.pathname === '/v1/progress') {
    const uuid = String(url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(uuid)) return send(res, 400, { error: 'bad uuid' });
    return send(res, 200, await coins.progress(uuid));
  }

  // ---- give coins to somebody else
  if (req.method === 'POST' && url.pathname === '/v1/coins/send') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });

    // the recipient is named, not proved: they are looked up among the players the relay has
    // seen, so coins can only go to a real account that has actually been on with Vesper
    const wanted = String(body.to || '').trim().toLowerCase();
    if (!wanted) return send(res, 400, { ok: false, reason: 'say who' });
    let target = null;
    for (const [id, e] of players) {
      if (e.name && e.name.toLowerCase() === wanted) { target = id; break; }
    }
    if (!target && /^[0-9a-f]{32}$/.test(wanted)) target = wanted;
    if (!target) {
      return send(res, 404, { ok: false, reason: 'not seen', who: String(body.to || '') });
    }

    const result = await coins.send(uuid, target, body.amount, String(body.username || ''));
    return send(res, result.ok ? 200 : 400, { ...result, to: String(body.to || '') });
  }

  // ---- the Secret Santa: thirty coins, once per player
  if (req.method === 'POST' && url.pathname === '/v1/santa') {
    let body;
    try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad json' }); }
    const uuid = await verified(body);
    if (!uuid) return send(res, 401, { error: 'not verified' });
    const result = await coins.secretSanta(uuid);
    return send(res, result.ok ? 200 : 400, result);
  }

  // ---- which doors are already open
  if (req.method === 'GET' && url.pathname === '/v1/calendar') {
    const uuid = String(url.searchParams.get('uuid') || '').replace(/-/g, '').toLowerCase();
    if (!/^[0-9a-f]{32}$/.test(uuid)) return send(res, 400, { error: 'bad uuid' });
    return send(res, 200, { day: coins.calendarDay(), opened: await coins.claimedDays(uuid) });
  }

  send(res, 404, { error: 'not found' });
});

coins.init().then(() => {
  server.listen(PORT, () => console.log('vesper relay listening on ' + PORT
    + ' (coins: ' + coins.status() + ')'));
});

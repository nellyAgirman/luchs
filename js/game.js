/* Niko – Spiellogik, Computer-Gegner und Oberfläche
   Im Online-Modus führt der Host-Rechner das Spiel (G), der Gast bekommt
   nur eine gefilterte Ansicht und schickt seine Eingaben als Aktionen (js/online.js). */
'use strict';

const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UNKNOWN = 6.5; // Erwartungswert einer unbekannten Karte

const ACTION_OF = (v) => (v === 7 || v === 8 ? 'peek' : v === 9 || v === 10 ? 'spy' : v === 11 || v === 12 ? 'swap' : null);
const ACTION_NAME = { peek: 'Blick', spy: 'Spähen', swap: 'Tausch' };
const ACTION_TEXT = {
  peek: 'eigene Karte ansehen',
  spy: 'fremde Karte ansehen',
  swap: 'blind tauschen',
};
const BOT_NAMES = ['Möwe', 'Kapitänin', 'Leuchtturm'];

let G = null; // Spielzustand
let busy = false; // blockiert Eingaben während Animationen/Computerzügen
let ME = 0; // Index der Person an diesem Bildschirm
let NET = { role: 'local' }; // 'local' | 'host' | 'guest' (siehe online.js)
// Einstellungen bleiben im Browser gespeichert (Name, Gedächtnishilfe, Würfeln)
const prefs = { memory: false, name: '', dice: true };
try { Object.assign(prefs, JSON.parse(localStorage.getItem('niko-prefs') || localStorage.getItem('luchs-prefs') || '{}')); } catch (e) { /* egal */ }
const savePrefs = () => { try { localStorage.setItem('niko-prefs', JSON.stringify(prefs)); } catch (e) { /* egal */ } };

const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/* ---------- Deck ---------- */
function buildDeck() {
  const deck = [];
  let id = 0;
  const add = (v, n) => { for (let i = 0; i < n; i++) deck.push({ id: id++, v, faceUp: false, knownBy: new Set() }); };
  add(0, 2);
  for (let v = 1; v <= 12; v++) add(v, 4);
  add(13, 2);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/* ---------- Spielstart / Runden ---------- */
// humans: Namen der menschlichen Mitspielenden (Index 0 = dieser Bildschirm / Host)
function newGame(settings, humans) {
  const players = humans.map((name) => ({ name, isHuman: true }));
  for (let i = 0; i < settings.opponents; i++) players.push({ name: BOT_NAMES[i], isHuman: false });
  G = {
    settings,
    gameId: Math.random().toString(36).slice(2, 8),
    players: players.map((p, i) => ({ ...p, idx: i, cards: [], total: 0, resetUsed: false, roundScore: null, history: [] })),
    round: 0,
    starter: 0, // ohne Würfeln beginnt, wer das Spiel gestartet hat
    dice: null,
    log: [],
  };
  if (settings.dice) {
    G.dice = rollDice(players.length);
    G.starter = G.dice.winner;
  }
  busy = false;
  newRound();
}

// Jede Person würfelt einmal; bei Gleichstand ganz oben wird neu gewürfelt
function rollDice(n) {
  for (;;) {
    const rolls = Array.from({ length: n }, () => 1 + Math.floor(Math.random() * 6));
    const max = Math.max(...rolls);
    if (rolls.filter((r) => r === max).length === 1) {
      return { id: Math.random().toString(36).slice(2, 8), rolls, winner: rolls.indexOf(max) };
    }
  }
}

const DICE_MS = 1300; // so lange rollen die Würfel
const DICE_HOLD_MS = 1700; // danach bleibt das Ergebnis stehen

function newRound() {
  G.round++;
  G.deck = buildDeck();
  G.discard = [];
  G.knockCaller = null;
  G.turnCount = 0;
  G.drawn = null;
  G.drawnFrom = null;
  G.selected = [];
  G.reveal = new Map(); // Karten-ID → Person, die sie gerade sieht
  G.hl = new Set();
  G.peeked = {};
  G.ready = [];
  G.swapOwn = null;
  G.result = null;
  for (const p of G.players) p.cards = [G.deck.pop(), G.deck.pop(), G.deck.pop(), G.deck.pop()];
  discardCard(G.deck.pop());
  for (const p of G.players) {
    if (p.isHuman) { G.peeked[p.idx] = []; continue; }
    // Computer-Gegner sehen sich zwei zufällige Karten an
    const idxs = [0, 1, 2, 3].sort(() => Math.random() - 0.5).slice(0, 2);
    idxs.forEach((i) => p.cards[i].knownBy.add(p.idx));
  }
  G.current = G.starter;
  const rolling = G.dice && G.round === 1;
  // Beim Würfeln erst nach dem Wurf ins Protokoll, sonst verrät es das Ergebnis
  const logStart = () => addLog(`<b>Runde ${G.round}</b> – ${esc(G.players[G.starter].name)} beginnt.`);
  if (!rolling) {
    logStart();
    G.phase = 'setupPeek';
    return render();
  }
  G.phase = 'dice';
  render();
  const game = G;
  setTimeout(() => {
    if (G !== game || G.phase !== 'dice') return;
    addLog('Gewürfelt: ' + G.players.map((p, i) => `${nm(i)} ${G.dice.rolls[i]}`).join(', '));
    logStart();
    G.phase = 'setupPeek';
    render();
  }, DICE_MS + DICE_HOLD_MS);
}

function finishSetupPeek(a) {
  if (G.phase !== 'setupPeek' || G.ready.includes(a) || !G.peeked[a] || G.peeked[a].length < 2) return;
  G.ready.push(a);
  for (const [id, who] of G.reveal) if (who === a) G.reveal.delete(id);
  if (G.players.every((p) => !p.isHuman || G.ready.includes(p.idx))) {
    G.reveal.clear();
    G.phase = null;
    startTurn();
  } else {
    render();
  }
}

/* ---------- Zugablauf ---------- */
const cur = () => G.players[G.current];
const nm = (pi) => esc(G.players[pi].name);

async function startTurn() {
  if (G.knockCaller !== null && G.current === G.knockCaller) return endRound();
  G.drawn = null; G.drawnFrom = null; G.selected = []; G.swapOwn = null;
  if (cur().isHuman) {
    G.phase = 'turn';
    busy = false;
    render();
  } else {
    G.phase = 'bot';
    busy = true;
    render();
    const game = G;
    await botTurn(G.current);
    if (G === game) finishTurn();
  }
}

async function finishTurn() {
  G.turnCount++;
  G.drawn = null; G.drawnFrom = null; G.selected = []; G.swapOwn = null;
  G.reveal.clear();
  G.phase = 'done';
  busy = true;
  render();
  if (G.deck.length === 0) {
    addLog('Der Nachziehstapel ist aufgebraucht – Rundenende.');
    return endRound();
  }
  G.current = (G.current + 1) % G.players.length;
  const game = G;
  await sleep(250);
  if (G === game) startTurn();
}

function discardCard(c) {
  c.faceUp = true;
  G.players.forEach((p) => c.knownBy.add(p.idx));
  G.discard.push(c);
}

function drawFromDeck(pi) {
  const c = G.deck.pop();
  c.knownBy.add(pi);
  G.drawn = c; G.drawnFrom = 'deck';
  return c;
}

function takeDiscard() {
  const c = G.discard.pop();
  G.drawn = c; G.drawnFrom = 'discard';
  return c;
}

/* Karte(n) aus der Reihe gegen die gezogene Karte tauschen.
   Gibt {ok, removed} zurück. */
function replaceCards(pi, idxs, card, fromDiscard) {
  const p = G.players[pi];
  idxs = [...idxs].sort((a, b) => a - b);
  const chosen = idxs.map((i) => p.cards[i]);
  // Die neue Karte liegt immer verdeckt in der Reihe – auch wenn sie vom Ablagestapel kam
  if (fromDiscard) G.players.forEach((q) => card.knownBy.add(q.idx));
  card.faceUp = false;

  if (idxs.length === 1) {
    p.cards[idxs[0]] = card;
    discardCard(chosen[0]);
    return { ok: true, removed: chosen };
  }
  const ok = chosen.every((c) => c.v === chosen[0].v);
  if (ok) {
    p.cards[idxs[0]] = card;
    for (let k = idxs.length - 1; k >= 1; k--) p.cards.splice(idxs[k], 1);
    chosen.forEach(discardCard);
    return { ok: true, removed: chosen };
  }
  // Fehlgeschlagen: Tausch wird abgebrochen. Die Karten wurden zum Prüfen aufgedeckt
  // (alle haben sie gesehen) und bleiben verdeckt liegen, die gezogene Karte kommt offen auf den Ablagestapel.
  chosen.forEach((c) => G.players.forEach((q) => c.knownBy.add(q.idx)));
  discardCard(card);
  return { ok: false, removed: [], shown: chosen };
}

// Nach einem Fehlversuch die geprüften Karten kurz für alle aufdecken, dann wieder umdrehen
async function flashCards(cards, ms = 1600) {
  const game = G;
  cards.forEach((c) => { c.faceUp = true; });
  G.hl = new Set(cards.map((c) => c.id));
  render();
  await sleep(ms);
  if (G !== game) return;
  cards.forEach((c) => { c.faceUp = false; });
  G.hl.clear();
  render();
}

function swapCards(pi, ci, oi, oci) {
  const a = G.players[pi], b = G.players[oi];
  [a.cards[ci], b.cards[oci]] = [b.cards[oci], a.cards[ci]];
}

function callKnock(pi) {
  G.knockCaller = pi;
  addLogFor(pi, '<b class="gold">Du rufst Kachpo!</b> Alle anderen haben noch einen Zug.', `<b class="gold">${nm(pi)} ruft Kachpo!</b> Alle anderen haben noch einen Zug.`);
  const who = G.players[pi].name; // online wird das Banner auch an die andere Seite geschickt
  flashBanner(who === "Du" ? "Du rufst Kachpo!" : `${who} ruft Kachpo!`);
}

/* ---------- Wertung ---------- */
const isJackpot = (cards) => cards.length === 4 && cards.map((c) => c.v).sort((a, b) => a - b).join(',') === '12,12,13,13';

function endRound() {
  G.phase = 'roundEnd';
  busy = true;
  for (const p of G.players) p.cards.forEach((c) => { c.faceUp = true; });
  const sums = G.players.map((p) => p.cards.reduce((s, c) => s + c.v, 0));
  const kami = G.players.findIndex((p) => isJackpot(p.cards));
  const notes = G.players.map(() => '');
  let scores;
  if (kami >= 0) {
    scores = G.players.map((p, i) => (i === kami ? 0 : 50));
    notes[kami] = 'Volltreffer!';
  } else {
    scores = [...sums];
    if (G.knockCaller !== null) {
      const c = G.knockCaller;
      const min = Math.min(...sums);
      if (sums[c] <= min) { scores[c] = 0; notes[c] = 'Kachpo geschafft'; }
      else { scores[c] = sums[c] + 10; notes[c] = 'Kachpo gescheitert (+10)'; }
    }
  }
  G.players.forEach((p, i) => {
    p.roundScore = scores[i];
    p.total += scores[i];
    if (p.total === 100 && !p.resetUsed) {
      p.total = 50; p.resetUsed = true;
      notes[i] = (notes[i] ? notes[i] + ', ' : '') + 'genau 100 → 50';
    }
    p.history.push(scores[i]);
  });
  const gameOver = G.players.some((p) => p.total > 100);
  addLog(`Runde ${G.round} vorbei: ` + G.players.map((p, i) => `${nm(i)} ${scores[i]}`).join(', '));
  const result = { sums, scores, notes, gameOver, shown: false };
  G.result = result;
  render();
  // Wertungsfenster leicht verzögert, damit man die aufgedeckten Karten sieht
  setTimeout(() => { if (G && G.result === result) { result.shown = true; render(); } }, 900);
}

function nextStarter() {
  const n = G.players.length;
  const min = Math.min(...G.players.map((p) => p.roundScore));
  for (let k = 0; k < n; k++) {
    const i = (G.starter + k) % n;
    if (G.players[i].roundScore === min) return i;
  }
  return 0;
}

function winner() {
  return [...G.players].sort((a, b) => a.total - b.total || a.roundScore - b.roundScore)[0];
}

/* ---------- Computer-Gegner ---------- */
const knows = (c, pi) => c.faceUp || c.knownBy.has(pi);
const est = (c, pi) => (knows(c, pi) ? c.v : UNKNOWN);

function bestPlacement(pi, card) {
  const p = G.players[pi];
  let best = null, gain = 0;
  const groups = {};
  p.cards.forEach((c, i) => { if (knows(c, pi)) (groups[c.v] = groups[c.v] || []).push(i); });
  for (const v of Object.keys(groups)) {
    const g = groups[v];
    if (g.length >= 2) {
      const gn = Number(v) * g.length - card.v;
      if (gn > gain + 0.5) { gain = gn; best = g; }
    }
  }
  p.cards.forEach((c, i) => {
    const gn = est(c, pi) - card.v;
    if (gn > gain) { gain = gn; best = [i]; }
  });
  return { idxs: best, gain };
}

function shouldCallKnock(pi) {
  const n = G.players.length;
  if (G.turnCount < n * 2) return false;
  const p = G.players[pi];
  const unknown = p.cards.filter((c) => !knows(c, pi)).length;
  const sum = p.cards.reduce((s, c) => s + est(c, pi), 0);
  const late = G.turnCount > n * 7 || G.deck.length < 10;
  const oppEst = Math.min(...G.players.filter((q) => q.idx !== pi)
    .map((q) => q.cards.reduce((s, c) => s + (knows(c, pi) ? c.v : 4.5), 0)));
  if (unknown === 0 && sum <= 4) return true;
  if (unknown <= 1 && sum <= (late ? 12 : 8) && sum < oppEst) return true;
  if (late && unknown === 0 && sum <= 14 && sum < oppEst - 2) return true;
  return false;
}

async function botTurn(pi) {
  const p = G.players[pi];
  const name = nm(pi);
  await sleep(800);
  if (G.knockCaller === null && shouldCallKnock(pi)) {
    callKnock(pi);
    render();
    await sleep(1400);
    return;
  }
  const top = G.discard[G.discard.length - 1];
  const fromPile = top ? bestPlacement(pi, top) : { gain: 0 };
  let card, fromDiscard;
  if (top && top.v <= 5 && fromPile.idxs && fromPile.gain >= 3) {
    card = takeDiscard(); fromDiscard = true;
    addLog(`${name} nimmt die ${card.v} vom Ablagestapel.`);
  } else {
    card = drawFromDeck(pi); fromDiscard = false;
    addLog(`${name} zieht vom Nachziehstapel.`);
  }
  render();
  await sleep(900);

  const plan = bestPlacement(pi, card);
  const action = fromDiscard ? null : ACTION_OF(card.v);
  const need = action ? 2.5 : 1.5;
  if (fromDiscard || (plan.idxs && plan.gain >= need)) {
    const idxs = plan.idxs || [0];
    G.hl = new Set(idxs.map((i) => p.cards[i].id));
    render();
    await sleep(700);
    const res = replaceCards(pi, idxs, card, fromDiscard);
    G.drawn = null;
    if (!res.ok) {
      addLog(`${name}s Mehrfachtausch schlägt fehl (${res.shown.map((c) => c.v).join(' und ')} sind nicht gleich) – ${card.v} kommt auf den Ablagestapel.`);
      await flashCards(res.shown);
      return;
    }
    G.hl = new Set([card.id]);
    if (idxs.length > 1) addLog(`${name} tauscht ${idxs.length} gleiche Karten ab!`);
    else addLog(`${name} tauscht eine Karte und legt ${res.removed[0].v} ab.`);
    render();
    await sleep(800);
    G.hl.clear();
    return;
  }

  // Ablegen, ggf. Aktion nutzen
  G.drawn = null;
  discardCard(card);
  addLog(`${name} legt ${card.v} ab.`);
  render();
  await sleep(600);
  if (action === 'peek') {
    const i = p.cards.findIndex((c) => !knows(c, pi));
    if (i >= 0) {
      p.cards[i].knownBy.add(pi);
      G.hl = new Set([p.cards[i].id]);
      addLog(`${name} nutzt <i>Blick</i> und sieht sich eine eigene Karte an.`);
      render(); await sleep(1000);
    }
  } else if (action === 'spy') {
    const opts = [];
    G.players.forEach((q) => { if (q.idx !== pi) q.cards.forEach((c, i) => { if (!knows(c, pi)) opts.push([q.idx, i]); }); });
    if (opts.length) {
      const [oi, ci] = opts[Math.floor(Math.random() * opts.length)];
      G.players[oi].cards[ci].knownBy.add(pi);
      G.hl = new Set([G.players[oi].cards[ci].id]);
      addLog(`${name} nutzt <i>Spähen</i> bei ${nm(oi)}.`);
      render(); await sleep(1000);
    }
  } else if (action === 'swap') {
    let w = 0;
    p.cards.forEach((c, i) => { if (est(c, pi) > est(p.cards[w], pi)) w = i; });
    const myV = est(p.cards[w], pi);
    let target = null, tv = Infinity;
    G.players.forEach((q) => { if (q.idx !== pi) q.cards.forEach((c, i) => { if (knows(c, pi) && c.v < tv) { tv = c.v; target = [q.idx, i]; } }); });
    if (!(target && myV - tv >= 3)) {
      target = null;
      if (knows(p.cards[w], pi) && myV >= 9) {
        const opts = [];
        G.players.forEach((q) => { if (q.idx !== pi) q.cards.forEach((c, i) => { if (!knows(c, pi)) opts.push([q.idx, i]); }); });
        if (opts.length) target = opts[Math.floor(Math.random() * opts.length)];
      }
    }
    if (target) {
      const [oi, oci] = target;
      G.hl = new Set([p.cards[w].id, G.players[oi].cards[oci].id]);
      render(); await sleep(600);
      swapCards(pi, w, oi, oci);
      addLogFor(oi, `${name} nutzt <i>Tausch</i> und tauscht mit dir.`, `${name} nutzt <i>Tausch</i> und tauscht mit ${nm(oi)}.`);
      render(); await sleep(1100);
    }
  }
  G.hl.clear();
}

/* ---------- Eingaben der Menschen ----------
   Jede Aktion bekommt als ersten Wert den Index der handelnden Person (a).
   Lokal ist das ME, im Online-Modus ruft der Host sie auch für den Gast auf. */
const myTurn = (a) => G && !busy && G.current === a && G.players[a].isHuman;

function onDeckClick(a) {
  if (!myTurn(a) || G.phase !== 'turn' || !G.deck.length) return;
  const c = drawFromDeck(a);
  G.phase = 'drawn';
  addLogFor(a, `Du ziehst eine ${c.v}.`, `${nm(a)} zieht vom Nachziehstapel.`);
  render();
}

function onDiscardClick(a) {
  if (!myTurn(a)) return;
  if (G.phase === 'turn' && G.discard.length) {
    const c = takeDiscard();
    G.phase = 'drawn';
    addLogFor(a, `Du nimmst die ${c.v} vom Ablagestapel.`, `${nm(a)} nimmt die ${c.v} vom Ablagestapel.`);
    render();
  } else if (G.phase === 'drawn' && G.drawnFrom === 'deck') {
    discardDrawn(a, false);
  }
}

function onCardClick(a, pi, ci) {
  if (busy || !G) return;
  const owner = G.players[pi];
  const card = owner && owner.cards[ci];
  if (!card) return;
  if (G.phase === 'setupPeek') {
    const pk = G.peeked[a];
    if (!pk || pi !== a || G.ready.includes(a) || pk.includes(ci) || pk.length >= 2) return;
    pk.push(ci);
    card.knownBy.add(a);
    G.reveal.set(card.id, a);
    return render();
  }
  if (!myTurn(a)) return;
  switch (G.phase) {
    case 'drawn':
      if (pi !== a) return;
      G.selected = G.selected.includes(ci) ? G.selected.filter((x) => x !== ci) : [...G.selected, ci];
      break;
    case 'peek':
      if (pi !== a) return;
      card.knownBy.add(a);
      G.reveal.set(card.id, a);
      G.phase = 'showing';
      addLogFor(a, 'Du siehst dir eine eigene Karte an.', `${nm(a)} sieht sich eine eigene Karte an.`);
      break;
    case 'spy':
      if (pi === a) return;
      card.knownBy.add(a);
      G.reveal.set(card.id, a);
      G.phase = 'showing';
      addLogFor(a, `Du siehst dir eine Karte von ${nm(pi)} an.`, `${nm(a)} sieht sich eine Karte von ${nm(pi)} an.`);
      break;
    case 'swapOwn':
      if (pi !== a) return;
      G.swapOwn = ci;
      G.phase = 'swapOpp';
      break;
    case 'swapOpp':
      if (pi === a) { G.swapOwn = ci; break; }
      doSwap(a, pi, ci);
      return;
    default:
      return;
  }
  render();
}

async function doSwap(a, oi, oci) {
  busy = true;
  G.hl = new Set([G.players[a].cards[G.swapOwn].id, G.players[oi].cards[oci].id]);
  swapCards(a, G.swapOwn, oi, oci);
  addLogFor(a, `Du tauschst blind mit ${nm(oi)}.`, `${nm(a)} tauscht blind mit ${nm(oi)}.`);
  G.phase = 'done';
  render();
  const game = G;
  await sleep(900);
  if (G !== game) return;
  G.hl.clear();
  finishTurn();
}

async function confirmReplace(a) {
  if (!myTurn(a) || G.phase !== 'drawn' || !G.selected.length) return;
  busy = true;
  const card = G.drawn;
  const fromDiscard = G.drawnFrom === 'discard';
  const n = G.selected.length;
  const res = replaceCards(a, G.selected, card, fromDiscard);
  G.drawn = null; G.selected = [];
  const game = G;
  if (!res.ok) {
    const vals = res.shown.map((c) => c.v).join(' und ');
    addLogFor(a, `Mehrfachtausch fehlgeschlagen – ${vals} sind nicht gleich. Deine Karten bleiben liegen, die ${card.v} kommt auf den Ablagestapel.`,
      `${nm(a)}s Mehrfachtausch schlägt fehl (${vals} sind nicht gleich) – ${card.v} kommt auf den Ablagestapel.`);
    flashBanner('Nicht gleich – Zug vorbei');
    G.phase = 'done';
    await flashCards(res.shown);
    if (G === game) finishTurn();
    return;
  }
  if (n === 1) addLogFor(a, `Du tauschst und legst ${res.removed[0].v} ab.`, `${nm(a)} tauscht eine Karte und legt ${res.removed[0].v} ab.`);
  else addLogFor(a, `Mehrfachtausch geglückt: ${n} × ${res.removed[0].v} abgelegt!`, `${nm(a)} tauscht ${n} × ${res.removed[0].v} ab!`);
  G.hl = new Set([card.id]);
  G.phase = 'done';
  render();
  await sleep(700);
  if (G !== game) return;
  G.hl.clear();
  finishTurn();
}

function discardDrawn(a, useAction) {
  if (!myTurn(a) || G.phase !== 'drawn' || G.drawnFrom !== 'deck') return;
  const card = G.drawn;
  G.drawn = null; G.selected = [];
  discardCard(card);
  const action = ACTION_OF(card.v);
  if (useAction && action) {
    addLogFor(a, `Du legst ${card.v} ab und nutzt <i>${ACTION_NAME[action]}</i>.`, `${nm(a)} legt ${card.v} ab und nutzt <i>${ACTION_NAME[action]}</i>.`);
    G.phase = action === 'swap' ? 'swapOwn' : action;
    render();
  } else {
    addLogFor(a, `Du legst ${card.v} ab.`, `${nm(a)} legt ${card.v} ab.`);
    finishTurn();
  }
}

function humanKnock(a) {
  if (!myTurn(a) || G.phase !== 'turn' || G.knockCaller !== null) return;
  callKnock(a);
  finishTurn();
}

function skipAction(a) {
  if (!myTurn(a) || !['peek', 'spy', 'swapOwn', 'swapOpp'].includes(G.phase)) return;
  addLogFor(a, 'Du lässt die Aktion aus.', `${nm(a)} lässt die Aktion aus.`);
  finishTurn();
}

function doneShowing(a) {
  if (!myTurn(a) || G.phase !== 'showing') return;
  finishTurn();
}

function nextRound() {
  if (!G || G.phase !== 'roundEnd' || !G.result || !G.result.shown || G.result.gameOver) return;
  G.starter = nextStarter();
  busy = false;
  newRound();
}

function rematch() {
  if (!G || G.phase !== 'roundEnd' || !G.result || !G.result.gameOver) return;
  newGame(G.settings, G.players.filter((p) => p.isHuman).map((p) => p.name));
}

// Alle Eingaben laufen über act(): lokal/Host direkt, beim Gast über das Netz
const ACTIONS = {
  ready: finishSetupPeek,
  deck: onDeckClick,
  pile: onDiscardClick,
  card: onCardClick,
  swap: confirmReplace,
  discard: (a) => discardDrawn(a, false),
  action: (a) => discardDrawn(a, true),
  knock: humanKnock,
  skip: skipAction,
  ok: doneShowing,
  next: nextRound,
  rematch,
};

function act(name, ...args) {
  if (NET.role === 'guest') return netSend({ type: 'act', name, args });
  if (G) ACTIONS[name](ME, ...args);
}

/* ---------- Darstellung ---------- */
function cardHTML(card, { show, small, selectable, selected, hl, hint, p, i, big } = {}) {
  const cls = ['card'];
  if (small) cls.push('small');
  if (big) cls.push('big');
  if (selectable) cls.push('selectable');
  if (selected) cls.push('selected');
  if (hl) cls.push('hl');
  const data = p !== undefined ? ` data-p="${p}" data-i="${i}"` : '';
  if (!card) return `<div class="card empty${small ? ' small' : ''}"></div>`;
  if (!show || card.v === null || card.v === undefined) {
    return `<div class="${cls.join(' ')} back"${data}><div class="back-inner"></div>${hint !== undefined ? `<span class="hint">${hint}</span>` : ''}</div>`;
  }
  const a = ACTION_OF(card.v);
  const hue = Math.round(160 - card.v * 12); // 0 = Grün … 13 = Rot
  return `<div class="${cls.join(' ')} front${card.faceUp && p !== undefined ? ' open' : ''}" style="--h:${hue}"${data}>
    <div class="face">
      <span class="num tl">${card.v}</span>
      <span class="mid">${card.v}</span>
      ${a ? `<span class="act ${a}">${ACTION_NAME[a]}</span>` : ''}
      <span class="num br">${card.v}</span>
    </div>
  </div>`;
}

function playerHTML(p) {
  const me = p.idx === ME;
  const myMove = G.current === ME && !busy;
  const isTurn = G.current === p.idx && !['roundEnd', 'setupPeek', 'dice'].includes(G.phase);
  const ph = G.phase;
  const pk = G.peeked[ME] || [];
  const cards = p.cards.map((c, i) => {
    const show = c.faceUp || G.reveal.get(c.id) === ME || ph === 'roundEnd';
    let selectable = false;
    if (me && ph === 'setupPeek') selectable = !!G.peeked[ME] && !G.ready.includes(ME) && pk.length < 2 && !pk.includes(i);
    else if (me) selectable = myMove && ['drawn', 'peek', 'swapOwn', 'swapOpp'].includes(ph);
    else selectable = myMove && ['spy', 'swapOpp'].includes(ph);
    const hint = me && prefs.memory && !show && c.knownBy.has(ME) ? c.v : undefined;
    const ownerActs = p.idx === G.current;
    return cardHTML(c, {
      show, small: !me, p: p.idx, i, hint,
      selectable,
      selected: ownerActs && ((ph === 'drawn' && G.selected.includes(i)) || (ph === 'swapOpp' && G.swapOwn === i)),
      hl: G.hl.has(c.id),
    });
  }).join('');
  const sum = ph === 'roundEnd' ? ` · Summe ${p.cards.reduce((s, c) => s + c.v, 0)}` : '';
  const waiting = ph === 'setupPeek' && p.isHuman && !G.ready.includes(p.idx) && !me ? ' <span class="wait-tag">merkt sich Karten …</span>' : '';
  return `<div class="player ${me ? 'me' : 'opp'}${isTurn ? ' active' : ''}${G.knockCaller === p.idx ? ' caller' : ''}">
    <div class="pname">${esc(p.name)}${me && NET.role !== 'local' ? ' (du)' : ''}${G.knockCaller === p.idx ? ' <span class="knock-tag">KACHPO</span>' : ''}${waiting}<span class="ptotal">${p.total} Pkt${sum}</span></div>
    <div class="row">${cards}</div>
  </div>`;
}

function promptAndButtons() {
  const ph = G.phase;
  const p = cur();
  let text = '', btns = '';
  const btn = (id, label, cls = '', dis = false) => `<button id="${id}" class="btn ${cls}"${dis ? ' disabled' : ''}>${label}</button>`;
  const mine = G.current === ME;
  if (ph === 'dice') {
    text = diceHTML();
  } else if (ph === 'setupPeek') {
    const pk = G.peeked[ME] || [];
    if (G.ready.includes(ME)) {
      const others = G.players.filter((q) => q.isHuman && !G.ready.includes(q.idx)).map((q) => esc(q.name));
      text = `Warte auf ${others.join(', ')} …`;
    } else {
      text = pk.length < 2 ? `Sieh dir <b>zwei</b> deiner Karten an (${pk.length}/2). Merk sie dir gut!` : 'Gemerkt? Danach werden sie wieder verdeckt.';
      if (pk.length === 2) btns = btn('b-ready', 'Gemerkt – los geht\'s', 'primary');
    }
  } else if (ph === 'roundEnd') {
    text = 'Runde vorbei – alle Karten werden aufgedeckt.';
  } else if (!mine) {
    text = `${esc(p.name)} ist am Zug …`;
  } else {
    switch (ph) {
      case 'turn':
        text = 'Du bist dran: Ziehe vom <b>Nachziehstapel</b>, nimm die oberste <b>Ablagekarte</b> oder ruf <b>Kachpo</b>.';
        btns = btn('b-knock', 'Kachpo!', 'knock', G.knockCaller !== null);
        break;
      case 'drawn': {
        const a = G.drawnFrom === 'deck' ? ACTION_OF(G.drawn.v) : null;
        text = G.drawnFrom === 'deck'
          ? 'Wähle eigene Karte(n) zum Tauschen – oder lege die Karte ab.'
          : 'Karte vom Ablagestapel: Du musst sie gegen eigene Karte(n) tauschen.';
        if (G.selected.length > 1) text += ` <span class="warn">Mehrfachtausch: Alle ${G.selected.length} Karten müssen gleich sein – sonst ist dein Zug vorbei!</span>`;
        btns = btn('b-swap', G.selected.length > 1 ? `${G.selected.length} Karten tauschen` : 'Tauschen', 'primary', !G.selected.length);
        if (G.drawnFrom === 'deck') {
          btns += btn('b-discard', 'Ablegen');
          if (a) btns += btn('b-action', `Ablegen + ${ACTION_NAME[a]} <small>(${ACTION_TEXT[a]})</small>`, 'action ' + a);
        }
        break;
      }
      case 'peek': text = '<b>Blick:</b> Klicke eine deiner Karten an, um sie anzusehen.'; btns = btn('b-skip', 'Aktion auslassen'); break;
      case 'spy': text = '<b>Spähen:</b> Klicke eine Karte eines Gegners an, um sie anzusehen.'; btns = btn('b-skip', 'Aktion auslassen'); break;
      case 'swapOwn': text = '<b>Tausch:</b> Wähle zuerst eine deiner Karten …'; btns = btn('b-skip', 'Aktion auslassen'); break;
      case 'swapOpp': text = '<b>Tausch:</b> … und jetzt die Karte eines Gegners. Getauscht wird blind.'; btns = btn('b-skip', 'Aktion auslassen'); break;
      case 'showing': text = 'Merk dir die Karte!'; btns = btn('b-ok', 'Gemerkt', 'primary'); break;
      default: text = '';
    }
  }
  if (G.knockCaller !== null && ph !== 'roundEnd' && ph !== 'dice') text = `<span class="knock-note">${G.knockCaller === ME ? "Du hast" : esc(G.players[G.knockCaller].name) + " hat"} Kachpo gerufen – letzte Züge!</span> ` + text;
  return { text, btns };
}

/* ---------- Würfeln, wer anfängt ----------
   Die Würfel rollen auf jedem Bildschirm selbst (Zufallsaugen), bis DICE_MS um ist,
   dann zeigen sie das Ergebnis, das der Host ausgewürfelt hat. */
const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const diceAnim = { id: null, end: 0, timer: null };

function dieHTML(v, win) {
  const cells = Array.from({ length: 9 }, (_, k) => `<i${PIPS[v].includes(k) ? ' class="pip"' : ''}></i>`).join('');
  return `<span class="die${win ? ' win' : ''}">${cells}</span>`;
}

function diceHTML() {
  const d = G.dice;
  if (!d) return '';
  const settled = diceAnim.id === d.id && Date.now() >= diceAnim.end;
  const boxes = G.players.map((p, i) => {
    const v = settled ? d.rolls[i] : 1 + Math.floor(Math.random() * 6);
    return `<span class="die-box${settled ? '' : ' rolling'}">${dieHTML(v, settled && i === d.winner)}<span>${p.idx === ME ? 'Du' : esc(p.name)}</span></span>`;
  }).join('');
  const who = d.winner === ME ? 'Du beginnst!' : `${esc(G.players[d.winner].name)} beginnt!`;
  return `<span class="dice-title">Wer fängt an?</span><span class="dice-row">${boxes}</span>
    <span class="dice-result${settled ? ' show' : ''}">${settled ? who : '&nbsp;'}</span>`;
}

function runDiceAnim() {
  if (!G || G.phase !== 'dice' || !G.dice) return;
  if (diceAnim.id !== G.dice.id) {
    diceAnim.id = G.dice.id;
    diceAnim.end = Date.now() + DICE_MS;
  }
  if (diceAnim.timer) return;
  diceAnim.timer = setInterval(() => {
    const done = !G || G.phase !== 'dice' || Date.now() >= diceAnim.end;
    if (G && G.phase === 'dice') $('#prompt').innerHTML = diceHTML();
    if (done) { clearInterval(diceAnim.timer); diceAnim.timer = null; }
  }, 90);
}

let roundModalKey = null;

function render() {
  if (!G) return;
  const n = G.players.length;
  const others = [];
  for (let k = 1; k < n; k++) others.push(G.players[(ME + k) % n]);
  $('#opponents').innerHTML = others.map(playerHTML).join('');
  $('#me').innerHTML = playerHTML(G.players[ME]);

  const top = G.discard[G.discard.length - 1];
  const myMove = G.current === ME && !busy;
  const canDraw = myMove && G.phase === 'turn';
  $('#deck').innerHTML = (G.deck.length ? cardHTML({ id: -1 }, { show: false, big: true, selectable: canDraw }) : cardHTML(null, { big: true })) +
    `<div class="pile-label">Nachziehstapel · ${G.deck.length}</div>`;
  $('#discard').innerHTML = (top ? cardHTML(top, { show: true, big: true, selectable: canDraw || (myMove && G.phase === 'drawn' && G.drawnFrom === 'deck'), hl: G.hl.has(top.id) }) : cardHTML(null, { big: true })) +
    '<div class="pile-label">Ablagestapel</div>';
  const showDrawn = G.drawn && (G.current === ME || G.drawnFrom === 'discard');
  $('#drawn').innerHTML = G.drawn
    ? cardHTML(G.drawn, { show: showDrawn, big: true }) + `<div class="pile-label">${G.current === ME ? 'Deine Karte' : esc(cur().name) + 's Karte'}</div>`
    : '';
  $('#drawn').classList.toggle('visible', !!G.drawn);

  if (G.phase === 'dice') runDiceAnim();
  const { text, btns } = promptAndButtons();
  $('#prompt').innerHTML = text;
  $('#buttons').innerHTML = btns;
  $('#round-info').innerHTML = `Runde ${G.round}${NET.role !== 'local' ? ` <span class="online-tag">online${NET.code ? ' · ' + esc(NET.code) : ''}</span>` : ''}`;
  $('#log').innerHTML = G.log.slice(-40).map((l) => `<li>${logText(l)}</li>`).reverse().join('');

  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('b-ready', () => act('ready'));
  on('b-knock', () => act('knock'));
  on('b-swap', () => act('swap'));
  on('b-discard', () => act('discard'));
  on('b-action', () => act('action'));
  on('b-skip', () => act('skip'));
  on('b-ok', () => act('ok'));

  // Wertungsfenster öffnen/schließen – gesteuert über den Spielzustand
  if (G.phase === 'roundEnd' && G.result && G.result.shown) {
    const key = `${G.gameId}-${G.round}`;
    if (roundModalKey !== key) { roundModalKey = key; showRoundModal(); }
  } else if (modalKind === 'round') {
    closeModal();
  }

  if (NET.role === 'host') scheduleSync();
}

// Log-Einträge: Text für alle oder {p, a: Text für p, b: Text für andere}
function addLog(msg) { if (G) G.log.push(msg); }
function addLogFor(pi, own, others) { if (G) G.log.push({ p: pi, a: own, b: others }); }
const logText = (e, viewer = ME) => (typeof e === 'string' ? e : e.p === viewer ? e.a : e.b);

function flashBanner(text) {
  const b = $('#banner');
  b.textContent = text;
  b.classList.remove('show');
  void b.offsetWidth;
  b.classList.add('show');
  if (NET.role === 'host') netSend({ type: 'banner', text });
}

/* ---------- Dialoge ---------- */
let modalKind = null;
function showModal(html, kind = 'other') {
  $('#modal-body').innerHTML = html;
  $('#modal').classList.add('open');
  modalKind = kind;
}
function closeModal() { $('#modal').classList.remove('open'); modalKind = null; }

function showRoundModal() {
  const { sums, scores, notes, gameOver } = G.result;
  const rows = G.players.map((p, i) => `<tr${G.knockCaller === i ? ' class="caller-row"' : ''}>
      <td>${esc(p.name)}</td><td>${sums[i]}</td><td class="pts">${scores[i] > 0 ? '+' : ''}${scores[i]}</td><td>${p.total}</td><td class="note">${notes[i]}</td></tr>`).join('');
  let head = `<h2>Runde ${G.round}</h2>`;
  let btn = '<button id="m-next" class="btn primary">Nächste Runde</button>';
  if (gameOver) {
    const w = winner();
    head = `<h2>Spielende!</h2><p class="winner">${w.idx === ME ? '🎉 Du gewinnst' : esc(w.name) + ' gewinnt'} mit ${w.total} Punkten.</p>`;
    btn = NET.role === 'local'
      ? '<button id="m-new" class="btn primary">Neues Spiel</button>'
      : '<button id="m-rematch" class="btn primary">Noch eine Partie</button><button id="m-leave" class="btn">Zum Menü</button>';
  }
  showModal(`${head}
    <table class="scores"><thead><tr><th>Spieler</th><th>Kartensumme</th><th>Punkte</th><th>Gesamt</th><th></th></tr></thead><tbody>${rows}</tbody></table>
    <div class="modal-actions">${btn}</div>`, 'round');
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on('m-next', () => act('next'));
  on('m-new', () => showStartModal());
  on('m-rematch', () => act('rematch'));
  on('m-leave', () => { netLeave(); showStartModal(); });
}

function showStartModal() {
  const params = new URLSearchParams(location.search);
  const joinCode = (params.get('join') || '').toUpperCase();
  showModal(`<div class="logo-big">NIKO</div>
    <p class="sub">Das Merkspiel – hab am Ende die niedrigste Kartensumme.</p>
    <label>Dein Name <input id="s-name" value="${esc(prefs.name)}" maxlength="14" placeholder="z. B. Nelly" autocomplete="nickname"></label>
    <p id="s-name-err" class="field-err"></p>
    <label class="check"><input type="checkbox" id="s-memory"${prefs.memory ? ' checked' : ''}> Gedächtnishilfe (bekannte Werte klein anzeigen)</label>
    <label class="check"><input type="checkbox" id="s-dice"${prefs.dice ? ' checked' : ''}> Würfeln, wer anfängt <small>(Testphase – aus: wer das Spiel startet, beginnt)</small></label>

    <div class="mode-box">
      <h3>Gegen den Computer</h3>
      <div class="mode-row">
        <select id="s-opp"><option value="1">1 Gegner</option><option value="2" selected>2 Gegner</option><option value="3">3 Gegner</option></select>
        <button id="s-start" class="btn primary">Spiel starten</button>
      </div>
    </div>

    <div class="mode-box">
      <h3>Online zu zweit</h3>
      <div class="mode-row">
        <button id="s-host" class="btn primary">Spiel erstellen</button>
        <span class="or">oder</span>
        <input id="s-code" placeholder="Code" maxlength="5" value="${esc(joinCode)}" autocomplete="off">
        <button id="s-join" class="btn">Beitreten</button>
      </div>
    </div>
    <div class="modal-actions"><button id="s-rules" class="btn ghost">Regeln</button></div>`, 'start');

  const readPrefs = () => {
    prefs.name = $('#s-name').value.trim();
    prefs.memory = $('#s-memory').checked;
    prefs.dice = $('#s-dice').checked;
    savePrefs();
  };
  // Online muss ein echter Name her, sonst liest die andere Seite „Du ist am Zug“
  const needName = () => {
    readPrefs();
    if (prefs.name && prefs.name.toLowerCase() !== 'du') return false;
    $('#s-name-err').textContent = 'Gib online bitte deinen Namen ein – den sieht die andere Person.';
    $('#s-name').classList.add('invalid');
    $('#s-name').focus();
    return true;
  };
  $('#s-name').oninput = () => { $('#s-name-err').textContent = ''; $('#s-name').classList.remove('invalid'); };
  $('#s-start').onclick = () => {
    readPrefs();
    netLeave();
    closeModal();
    newGame({ opponents: Number($('#s-opp').value), dice: prefs.dice }, [prefs.name || 'Du']);
  };
  $('#s-host').onclick = () => { if (!needName()) hostOnline(); };
  const join = () => {
    const code = $('#s-code').value.trim().toUpperCase();
    if (needName()) return;
    if (code.length < 4) { $('#s-code').focus(); return; }
    joinOnline(code);
  };
  $('#s-join').onclick = join;
  $('#s-code').onkeydown = (e) => { if (e.key === 'Enter') join(); };
  $('#s-memory').onchange = () => { prefs.memory = $('#s-memory').checked; savePrefs(); render(); };
  $('#s-rules').onclick = () => showRules(true);
}

function showRules(backToStart) {
  showModal(`<h2>So geht Niko</h2>
    <div class="rules">
    <p><b>Worum geht's?</b> Merk dir deine verdeckten Karten und drück deine Summe so tief wie möglich. Wer nach einer Runde über 100 Gesamtpunkte kommt, beendet das Spiel – dann gewinnt, wer am wenigsten hat.</p>
    <p><b>Los geht's:</b> Du bekommst 4 Karten verdeckt vor dich und darfst zwei davon kurz anschauen. Danach siehst du sie nur noch, wenn eine Aktion es erlaubt.</p>
    <p><b>Dein Zug:</b> Nimm eine Karte vom Stapel, schnapp dir die oberste offene Karte – oder ruf <b>Kachpo</b>.</p>
    <ul>
      <li>Eine Stapelkarte darfst du gegen eine deiner Karten austauschen oder direkt wegwerfen. Wirfst du sie weg, bekommst du je nach Wert eine Aktion:</li>
      <li><span class="chip peek">7–8 Blick</span> schau dir eine deiner Karten an</li>
      <li><span class="chip spy">9–10 Spähen</span> schau dir eine Karte von jemand anderem an</li>
      <li><span class="chip swap">11–12 Tausch</span> tausche eine deiner Karten ungesehen mit einer fremden</li>
      <li>Die offene Karte musst du einbauen. Sie kommt verdeckt in deine Reihe – merk sie dir.</li>
      <li><b>Paare & mehr:</b> Du kannst mehrere gleiche Karten auf einmal gegen eine neue austauschen – deine Reihe schrumpft. Liegst du daneben, wird der Tausch abgebrochen: Alle sehen kurz deine Karten, sie bleiben verdeckt liegen, die gezogene Karte kommt offen auf den Ablagestapel und dein Zug ist vorbei.</li>
    </ul>
    <p><b>Kachpo:</b> Du glaubst, du liegst vorn? Dann ruf Kachpo – alle anderen sind noch genau einmal dran. Hast du danach die kleinste (oder gleich kleinste) Summe, kassierst du 0 Punkte. Sonst gibt's deine Summe plus 10 Strafpunkte.</p>
    <p><b>Volltreffer:</b> Liegen am Ende genau 12, 12, 13 und 13 vor dir, bekommst du 0 und alle anderen 50 Punkte.</p>
    <p><b>Rettung:</b> Landest du genau auf 100 Punkten, fällst du zurück auf 50 – aber nur einmal pro Spiel.</p>
    </div>
    <div class="modal-actions"><button id="r-close" class="btn primary">${backToStart ? 'Zurück' : 'Weiter spielen'}</button></div>`);
  $('#r-close').onclick = () => {
    if (backToStart) return showStartModal();
    closeModal();
    roundModalKey = null; // ggf. Wertungsfenster wieder zeigen
    render();
  };
}

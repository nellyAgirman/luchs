/* Niko – Online-Modus zu zweit über WebRTC (PeerJS).
   Der Host-Rechner führt das Spiel. Der Gast bekommt nach jeder Änderung eine
   gefilterte Ansicht (verdeckte Karten ohne Wert) und schickt nur seine Eingaben.
   Der öffentliche PeerJS-Server vermittelt nur den Verbindungsaufbau. */
'use strict';

const PEER_PREFIX = 'niko-merkspiel-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const GUEST = 1; // Index des Gasts im Spiel des Hosts

const makeCode = () => Array.from({ length: 5 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join('');
const cleanName = (s) => String(s || '').trim().slice(0, 14) || 'Gast';

function netSend(msg) {
  if (NET.conn && NET.conn.open) NET.conn.send(msg);
}

function netLeave() {
  const old = NET;
  NET = { role: 'local' };
  ME = 0;
  clearTimeout(old.timer);
  try { if (old.conn) old.conn.close(); } catch (e) { /* egal */ }
  try { if (old.peer) old.peer.destroy(); } catch (e) { /* egal */ }
  if (old.role !== 'local') { G = null; busy = false; clearTable(); }
}

function clearTable() {
  for (const id of ['#opponents', '#me', '#deck', '#discard', '#drawn', '#prompt', '#buttons', '#log', '#round-info']) $(id).innerHTML = '';
  $('#drawn').classList.remove('visible');
}

function peerAvailable() {
  if (typeof Peer !== 'undefined') return true;
  showNetModal('Online-Modus nicht verfügbar', 'Die Verbindungs-Bibliothek konnte nicht geladen werden. Bist du mit dem Internet verbunden?');
  return false;
}

function showNetModal(title, text, buttons = '<button id="n-menu" class="btn primary">Zum Menü</button>') {
  showModal(`<h2>${title}</h2><p>${text}</p><div class="modal-actions">${buttons}</div>`, 'net');
  const m = document.getElementById('n-menu');
  if (m) m.onclick = () => { netLeave(); showStartModal(); };
}

function peerErrorText(err) {
  switch (err && err.type) {
    case 'peer-unavailable': return 'Unter diesem Code läuft gerade kein Spiel. Prüf den Code – und ob das Spiel auf dem anderen Rechner noch offen ist.';
    case 'network':
    case 'server-error':
    case 'socket-error':
    case 'socket-closed': return 'Der Vermittlungsserver ist nicht erreichbar. Prüf die Internetverbindung und versuch es noch einmal.';
    case 'browser-incompatible': return 'Dieser Browser unterstützt keine direkten Verbindungen (WebRTC). Nimm am besten Chrome, Edge oder Firefox.';
    default: return 'Die Verbindung hat nicht geklappt' + (err && err.type ? ` (${err.type})` : '') + '. Versuch es noch einmal.';
  }
}

/* ---------- Host ---------- */
function hostOnline(attempt = 0) {
  if (!peerAvailable()) return;
  netLeave();
  const code = makeCode();
  const peer = new Peer(PEER_PREFIX + code);
  NET = { role: 'host', peer, conn: null, code, started: false };
  showNetModal('Spiel erstellen', 'Verbinde mit dem Vermittlungsserver …', '<button id="n-menu" class="btn">Abbrechen</button>');

  peer.on('open', () => { if (NET.peer === peer && !NET.started) showLobby(); });
  peer.on('error', (err) => {
    if (NET.peer !== peer) return;
    if (err.type === 'unavailable-id' && attempt < 3) return hostOnline(attempt + 1);
    if (NET.started) { flashBanner('Verbindungsproblem'); return; }
    showNetModal('Das hat nicht geklappt', peerErrorText(err));
  });
  // Verbindung zum Vermittlungsserver weg: neu anmelden, damit der Gast (wieder) beitreten kann
  peer.on('disconnected', () => { if (NET.peer === peer && !peer.destroyed) setTimeout(() => { try { peer.reconnect(); } catch (e) { /* egal */ } }, 1500); });
  peer.on('connection', (conn) => {
    conn.on('data', (msg) => onHostMessage(conn, msg));
    conn.on('close', () => { if (NET.conn === conn) onGuestLost(); });
  });
}

function showLobby() {
  const link = `${location.origin}${location.pathname}?join=${NET.code}`;
  const isLocal = /^(localhost|127\.|\[::1\])/.test(location.hostname) || location.protocol === 'file:';
  showNetModal('Warte auf Mitspielerin …', `
      Schick diesen Code an die Person, mit der du spielen willst:
      <span class="room-code">${NET.code}</span>
      ${isLocal ? '<span class="small-note">Sie braucht das Spiel dafür auch – am einfachsten über die Online-Adresse (siehe README).</span>'
        : `oder diesen Link: <span class="room-link">${esc(link)}</span>`}`,
    `<button id="n-copy" class="btn primary">${isLocal ? 'Code kopieren' : 'Link kopieren'}</button><button id="n-menu" class="btn">Abbrechen</button>`);
  $('#n-copy').onclick = () => {
    navigator.clipboard.writeText(isLocal ? NET.code : link).then(() => { $('#n-copy').textContent = 'Kopiert ✓'; }, () => {});
  };
}

function onHostMessage(conn, msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'hello') {
    // Die neueste Verbindung gilt (z. B. nach Neuladen beim Gast)
    if (NET.conn && NET.conn !== conn) { const old = NET.conn; NET.conn = null; try { old.close(); } catch (e) { /* egal */ } }
    NET.conn = conn;
    const name = cleanName(msg.name);
    if (!NET.started) {
      NET.started = true;
      closeModal();
      newGame({ opponents: 0, dice: prefs.dice }, [prefs.name, name]);
      flashBanner(`${name} ist da!`);
    } else {
      if (modalKind === 'net') closeModal();
      addLog(`${esc(G.players[GUEST].name)} ist wieder verbunden.`);
      roundModalKey = null;
      render();
      flashBanner(`${G.players[GUEST].name} ist zurück`);
    }
    return;
  }
  if (conn !== NET.conn || !G) return;
  if (msg.type === 'act' && Object.prototype.hasOwnProperty.call(ACTIONS, msg.name)) {
    const args = Array.isArray(msg.args) ? msg.args.slice(0, 2).map(Number) : [];
    ACTIONS[msg.name](GUEST, ...args);
  }
}

function onGuestLost() {
  NET.conn = null;
  if (!G) return;
  const name = G.players[GUEST].name;
  addLog(`${esc(name)} hat die Verbindung verloren.`);
  render();
  showNetModal('Verbindung unterbrochen',
    `${esc(name)} ist nicht mehr verbunden. Mit dem Code <b>${NET.code}</b> kann sie wieder beitreten – das Spiel geht dann genau hier weiter.`,
    '<button id="n-menu" class="btn">Spiel beenden</button>');
}

// Nach jeder Darstellung bekommt der Gast den neuen Stand (gebündelt pro Takt)
let syncQueued = false;
function scheduleSync() {
  if (syncQueued) return;
  syncQueued = true;
  queueMicrotask(() => {
    syncQueued = false;
    if (NET.role === 'host' && G) netSend({ type: 'state', s: viewFor(GUEST) });
  });
}

// Ansicht für Person pi: Werte nur für Karten, die sie gerade sehen darf.
// Verdeckte Karten anderer bekommen nie einen Wert mit – auch wenn pi sie sich gemerkt hat.
function viewFor(pi) {
  const end = G.phase === 'roundEnd';
  const mc = (c, mine) => c && {
    id: c.id,
    faceUp: c.faceUp,
    k: mine && c.knownBy.has(pi),
    v: c.faceUp || end || G.reveal.get(c.id) === pi || (mine && c.knownBy.has(pi)) ? c.v : null,
  };
  return {
    me: pi,
    busy,
    gameId: G.gameId,
    round: G.round, starter: G.starter, current: G.current, phase: G.phase,
    knockCaller: G.knockCaller, turnCount: G.turnCount,
    drawn: mc(G.drawn, G.current === pi || G.drawnFrom === 'discard'), drawnFrom: G.drawnFrom,
    dice: G.dice,
    selected: G.selected, swapOwn: G.swapOwn,
    hl: [...G.hl],
    reveal: [...G.reveal].filter(([, who]) => who === pi),
    peeked: G.peeked, ready: G.ready,
    deck: G.deck.length,
    discard: G.discard.map((c) => mc(c, true)),
    players: G.players.map((p) => ({
      name: p.name, idx: p.idx, isHuman: p.isHuman, total: p.total, resetUsed: p.resetUsed,
      roundScore: p.roundScore, history: p.history, cards: p.cards.map((c) => mc(c, p.idx === pi)),
    })),
    log: G.log.slice(-40).map((e) => logText(e, pi)),
    result: G.result,
  };
}

/* ---------- Gast ---------- */
function joinOnline(code) {
  if (!peerAvailable()) return;
  netLeave();
  const peer = new Peer();
  NET = { role: 'guest', peer, conn: null, code, gotState: false };
  showNetModal('Beitreten', `Verbinde mit Spiel <b>${esc(code)}</b> …`, '<button id="n-menu" class="btn">Abbrechen</button>');

  peer.on('open', () => {
    if (NET.peer !== peer) return;
    const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
    NET.conn = conn;
    conn.on('open', () => conn.send({ type: 'hello', name: prefs.name }));
    conn.on('data', onGuestMessage);
    conn.on('close', () => { if (NET.conn === conn) onHostLost(); });
  });
  peer.on('error', (err) => {
    if (NET.peer !== peer) return;
    if (NET.gotState && err.type !== 'peer-unavailable') { flashBanner('Verbindungsproblem'); return; }
    showJoinError(peerErrorText(err));
  });
  NET.timer = setTimeout(() => {
    if (NET.peer === peer && !NET.gotState) {
      showJoinError('Die Verbindung kommt nicht zustande. Manchmal blockiert ein strenges Netzwerk (Firma, Schule, Uni) direkte Verbindungen – probier es notfalls über den Handy-Hotspot.');
    }
  }, 20000);
}

function showJoinError(text) {
  const code = NET.code;
  showNetModal('Das hat nicht geklappt', text,
    '<button id="n-retry" class="btn primary">Nochmal versuchen</button><button id="n-menu" class="btn">Zum Menü</button>');
  $('#n-retry').onclick = () => joinOnline(code);
}

function onGuestMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'state') {
    if (!NET.gotState) { NET.gotState = true; clearTimeout(NET.timer); }
    if (modalKind === 'net') closeModal();
    applyView(msg.s);
  } else if (msg.type === 'banner') {
    flashBanner(String(msg.text));
  }
}

function applyView(s) {
  ME = s.me;
  busy = s.busy;
  const uc = (c) => c && { id: c.id, v: c.v, faceUp: c.faceUp, knownBy: new Set(c.k ? [ME] : []) };
  G = {
    ...s,
    deck: new Array(s.deck).fill(null),
    discard: s.discard.map(uc),
    drawn: uc(s.drawn),
    hl: new Set(s.hl),
    reveal: new Map(s.reveal),
    players: s.players.map((p) => ({ ...p, cards: p.cards.map(uc) })),
  };
  render();
}

function onHostLost() {
  NET.conn = null;
  if (!NET.gotState) return showJoinError('Das Spiel hat die Verbindung beendet.');
  const code = NET.code;
  showNetModal('Verbindung unterbrochen',
    'Die Verbindung zum Spiel ist weg. Wenn das Spiel auf dem anderen Rechner noch offen ist, kannst du wieder beitreten.',
    '<button id="n-retry" class="btn primary">Wieder verbinden</button><button id="n-menu" class="btn">Zum Menü</button>');
  $('#n-retry').onclick = () => joinOnline(code);
}

/* ---------- Initialisierung ---------- */
document.addEventListener('click', (e) => {
  if (e.target.closest('#modal')) return;
  const cardEl = e.target.closest('.card[data-p]');
  if (cardEl) return act('card', Number(cardEl.dataset.p), Number(cardEl.dataset.i));
  if (e.target.closest('#deck .card')) return act('deck');
  if (e.target.closest('#discard .card')) return act('pile');
});
$('#btn-rules').onclick = () => showRules(!G);
$('#btn-new').onclick = () => {
  if (NET.role !== 'local' && G && !confirm('Das Online-Spiel verlassen?')) return;
  netLeave();
  showStartModal();
};
window.addEventListener('beforeunload', () => { try { if (NET.peer) NET.peer.destroy(); } catch (e) { /* egal */ } });
showStartModal();

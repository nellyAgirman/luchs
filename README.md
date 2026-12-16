# Niko – das Merkspiel im Browser

Ein Kartenspiel fürs Gedächtnis: Merk dir deine verdeckten Karten und komm mit der kleinsten Summe ins Ziel. Du spielst allein gegen 1–3 Computer-Gegner oder online zu zweit.

**Online spielen:** <https://nellyagirman.github.io/niko/>

## Lokal starten

Einfach `index.html` im Browser öffnen – oder mit lokalem Server:

```powershell
node serve.mjs
```

Dann <http://127.0.0.1:5173> öffnen.

## Spielregeln

- 52 Karten: zweimal 0 und 13, je viermal 1–12
- Jede Person bekommt 4 verdeckte Karten und schaut sich zu Beginn zwei davon an
- Im eigenen Zug: Karte vom Stapel nehmen, oberste offene Karte nehmen oder **Kachpo** rufen
- Wer eine Stapelkarte wegwirft, bekommt eine Aktion: 7–8 **Blick** (eigene Karte ansehen), 9–10 **Spähen** (fremde Karte ansehen), 11–12 **Tausch** (blind tauschen)
- Getauschte Karten kommen immer verdeckt in die Reihe – auch die vom Ablagestapel
- Mehrere gleiche Karten auf einmal tauschen – bei einem Fehlversuch wird der Tausch abgebrochen, die Karten bleiben verdeckt liegen, die gezogene Karte kommt auf den Ablagestapel und der Zug ist vorbei
- Nach dem Kachpo-Ruf sind alle anderen noch einmal dran; die Runde endet auch, wenn der Stapel leer ist
- Wertung: Wer Kachpo gerufen hat und die kleinste (oder gleich kleinste) Summe hat, bekommt 0, sonst Summe + 10. **Volltreffer** (12, 12, 13, 13) → 0, alle anderen 50
- Genau 100 Punkte fallen einmal pro Spiel auf 50 zurück; über 100 endet das Spiel, die kleinste Gesamtsumme gewinnt
- Die nächste Runde beginnt, wer in der letzten Runde die wenigsten Punkte bekommen hat

## Optionen

- **Gedächtnishilfe**: zeigt die Werte deiner bekannten Karten als kleines Abzeichen
- **Würfeln, wer anfängt** (Testschalter, standardmäßig an): Zu Spielbeginn würfeln alle, die höchste Zahl beginnt. Aus: Wer das Spiel startet bzw. erstellt, beginnt

## Dateien

- `index.html` – Seitengerüst
- `css/style.css` – Design (Waldgrün, Bernstein, cremefarbene Karten mit Farbverlauf nach Wert)
- `js/game.js` – Spiellogik, Computer-Gegner, Darstellung
- `js/online.js` – Online-Modus (Verbindung, Abgleich zwischen den Rechnern)

## Online zu zweit

1. Eine Person klickt im Startmenü auf **Spiel erstellen** und bekommt einen fünfstelligen Code.
2. Die andere Person gibt den Code unter **Online zu zweit** ein und klickt auf **Beitreten** (oder öffnet den Link `…?join=CODE`).
3. Beide sehen sich ihre zwei Karten an, danach geht es abwechselnd los.

Technik: Die Rechner verbinden sich direkt per WebRTC ([PeerJS](https://peerjs.com)). Ein eigener Server ist nicht nötig, nur der kostenlose PeerJS-Vermittlungsserver für den Verbindungsaufbau. Das Spiel läuft auf dem Rechner, der es erstellt hat. Die andere Seite bekommt nur die Karten zu sehen, die sie kennen darf.
Wer die Verbindung verliert (z. B. durch Neuladen), tritt mit demselben Code wieder bei, und das Spiel geht an derselben Stelle weiter.

Sehr strenge Netzwerke (Firma, Uni) können die direkte Verbindung blockieren. Dann hilft oft ein Handy-Hotspot.

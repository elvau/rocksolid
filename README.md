# Rocksolid Loot

Lootübersicht der WoW-Forever-Gilde Rocksolid. Statische Seite ohne Build-Schritt, Daten aus RCLootCouncil.

## Wo die Daten liegen

Alles liegt in einer Datenbank bei Cloudflare (D1). Lootseite, LC-Bereich und Loot-Sync greifen darauf zu, Änderungen
sind sofort sichtbar. `data/*.json` im Repo ist die Sicherung: Die GitHub Action *Datensicherung* schreibt sie einmal
am Tag. Antwortet die Datenbank nicht, zeigt die Lootseite diese Sicherung und sagt das dazu.

**`data/*.json` nicht von Hand ändern**, die nächste Sicherung überschreibt es. `wowsims`, `items` und `gear` kommen nicht aus
der Datenbank, siehe [BiS-Übersicht](#bis-übersicht).

Im Gratis-Tarif von Cloudflare entstehen keine Kosten: Ist das Tageslimit erreicht, gibt es bis Mitternacht UTC Fehler
statt einer Rechnung. Ein Seitenaufruf liest höchstens jede Vergabe einmal, oft nur eine Zeile. Erlaubt sind 5 Millionen
Zeilen am Tag.

## Veröffentlichen (einmalig)

GitHub: *Settings → Pages → Deploy from a branch → `main` / `(root)`*. Die Seite liegt danach unter
<https://elvau.github.io/rocksolid/>.

## Automatischer Sync mit WoW

WoW-Addons dürfen nicht ins Internet. Deshalb arbeiten zwei Teile zusammen: Das Addon `RocksolidLoot` schreibt die
RCLootCouncil-Historie in eine Datei, `Loot-Sync` schickt sie an die Lootseite. In die andere Richtung holt `Loot-Sync` den
Stand der Lootseite, und das Addon trägt ihn in die Historie ein. Pro Raidgruppe muss mindestens eine Person hochladen.
Wer den gemeinsamen Stand im eigenen Addon haben will, braucht beides. Mehrere gleichzeitig stören sich nicht.

**Einrichten (einmalig, Windows)**

1. Dieses Repo herunterladen: *Code → Download ZIP*, entpacken.
2. Den Ordner `sync/RocksolidLoot` nach `World of Warcraft/<Forever-Ordner>/Interface/AddOns/` kopieren, neben `RCLootCouncil`.
3. Einloggen, `/rsloot` eingeben.
4. Im LC-Bereich unter *Sync und Import* einen Schlüssel für diesen PC erstellen und kopieren.
5. `sync/Loot-Sync.cmd` starten und den Schlüssel einfügen. Windows speichert ihn verschlüsselt für dein Benutzerkonto.

Mit dem Schlüssel lässt sich nur Loot einliefern. Geht er verloren oder verlässt jemand das Council: im LC-Bereich
*Sperren*. Einen neuen setzen: `Loot-Sync.cmd -NewKey`.

**Umstieg von der alten Version mit GitHub-Token:** `Loot-Sync.ps1` durch die neue ersetzen, starten, Schlüssel
einfügen. Nach dem ersten erfolgreichen Sync entfernt das Skript den alten Token vom PC. Den Token danach auch auf
GitHub löschen. Die alte Version schreibt nur noch in die Sicherung, ihr Loot erscheint nicht auf der Seite.

**Nach jedem Raid**

`Loot-Sync.cmd` offen haben und `/rsloot` eingeben. Das lädt die Oberfläche neu, denn WoW schreibt die Datei nur bei
`/reload`, Logout und Spielende. Ausloggen reicht also auch. Wenige Sekunden später ist der Loot online.

Es kommen nur neue und geänderte Einträge dazu. Entfernt wird nur, was im Addon nachträglich zu Disenchant und Ähnlichem wurde.

**Von der Webseite ins Addon**

`Loot-Sync` holt den Stand beim Start, nach jedem Hochladen und sonst alle zwei Minuten. Er kommt beim nächsten `/rsloot`,
`/reload` oder Einloggen in die Historie von RCLootCouncil, der Chat meldet Änderungen:

- Vergaben der anderen Raidgruppen und Nachträge des LC kommen dazu. Votes, Notizen und ersetzte Ausrüstung fehlen dort,
  ebenso Disenchant und Ähnliches, denn das steht nicht auf der Webseite.
- Geänderte Spieler und Antworten gelten auch im Addon, gelöschte Vergaben verschwinden. Nimmt das LC das zurück, stellt das
  Addon den alten Eintrag wieder her. Auf der Webseite bleibt das Original die ganze Zeit erhalten.
- Bei Vergaben mit Korrektur gewinnt die Webseite. Alles andere an eigenen Vergaben bleibt unberührt.

Löschen immer auf der Webseite: Was nur im Addon gelöscht wird, kommt von dort zurück. Auf Servern ohne Gildenloot trägt das
Addon nichts ein, solange dort niemand `/rsloot` eingibt.

**Update von Version 1:** WoW beenden, `WTF/Account/<Konto>/SavedVariables/RCLootCouncil.lua` als Sicherung kopieren, den Ordner
`RocksolidLoot` im AddOns-Ordner und `Loot-Sync.ps1` ersetzen, `Loot-Sync.cmd` neu starten, dann WoW starten.

## Raidgruppen

Im LC-Bereich steht, welcher Lootmeister (Owner in RCLootCouncil) zu welcher Raidgruppe gehört
(derzeit LC-Micky und LC-Lilly, dort auch umbenennbar). Der Wochentag spielt
keine Rolle, Zusatztage im Progress laufen also von allein richtig.

Fällt der Lootmeister aus, erkennt die Seite die Raidgruppe an den Spielern. Jeder hat als Stammgruppe die, in der er an
den meisten Raidtagen Loot bekommen hat; gelegentliches Aushelfen ändert daran nichts. Mindestens zwei Gewinner müssen
dieselbe Stammgruppe haben, und doppelt so viele wie aus der anderen. Ist es nicht eindeutig, steht der Loot unter „Nicht zugeordnet“.
Im LC-Bereich lässt sich jeder Raidtag von Hand festlegen oder ausblenden, etwa bei Raids mit einer fremden Gilde.
Links wie `…/rocksolid/#do-so` öffnen direkt eine Raidgruppe, `#do-so/onyxias-lair` zusätzlich eine Instanz. Das Kürzel
in der Adresse (`mi-so`, `do-so`) ändert sich beim Umbenennen nicht, alte Links gehen weiter.

## Instanzen

Für jede Instanz, die im Loot vorkommt, entsteht oben auf der Lootseite von allein ein Block. Gezählt und sortiert
wird nur innerhalb der gewählten Instanz, Onyxia verfälscht also nicht die Zahlen aus Hyjal. **Alle Raids** zählt
alles zusammen und steht ganz links. Danach kommt zuerst die Instanz, in der in den letzten vier Wochen am meisten verteilt wurde. Mit ihr öffnet
die Seite.

Setteile haben im Spiel keinen Slot. Die Liste `TOKEN_SLOTS` in `loot.js` ist deshalb bei neuen Instanzen zu ergänzen,
sonst steht dort „Sonstiges“.

## Anmelden und direkt bearbeiten

Oben auf der Lootseite kann sich jeder vom Gilden-Discord anmelden. Mit der LC-Rolle erscheint an jeder Vergabe
**Bearbeiten**, in der aufgeklappten Spielerzeile und unter *Raidtage*. Gespeichert wird sofort. Ohne die Rolle
ändert die Anmeldung an der Ansicht nichts. Bei GitHub Pages führt der Knopf auf die Cloudflare-Adresse, nur dort gibt es eine Anmeldung.

Jede Korrektur und jeder Nachtrag braucht einen Kommentar. Er steht an der Vergabe hinter „vom LC angepasst“ und
erscheint beim Darüberfahren oder Antippen, zusammen mit dem alten Wert, Name und Datum. Er ist öffentlich.

**Löschen** im selben Dialog nimmt eine Vergabe von der Seite, ebenfalls mit Kommentar. Der Sync bringt sie nicht zurück.
Rückgängig geht es im LC-Bereich: *Zeigen → Gelöscht*, *Bearbeiten*, *Wiederherstellen*.

## BiS-Übersicht

`/bis.html` vergleicht jeden Raider mit der BiS-Liste seiner Mainspec: je Spieler, je Item („wer braucht das noch?“) und
die Listen selbst. Ein Slot gilt als erledigt, wenn das Item in einem Log der Gilde getragen wurde oder laut Lootliste
vergeben ist. Tier-Token zählen für das Setteil im selben Slot. Taschen und Bank stehen in keinem Log.

**Woher die Daten kommen:** Die GitHub Action *BiS-Daten* holt jede Nacht die BiS-Listen aus
[WoWSims](https://github.com/wowsims/forever) (`data/wowsims.json`, `data/items.json`) und Ausrüstung und Spec aus
[Warcraft Logs](https://forever.warcraftlogs.com) (`data/gear.json`). Die Ausrüstung, die die Lootseite beim Aufklappen eines
Spielers zeigt, kommt aus Blizzards Arsenal (`data/armory.json`), Bilder und Icons direkt von Blizzard und Wowhead. Lässt sich eine Quelle nicht vollständig lesen, bleibt
ihr alter Stand, und GitHub schickt eine Mail.

**Was das LC ändert**, liegt getrennt darüber in der Datenbank. Ein Update von WoWSims überschreibt es nicht, alle nicht
geänderten Slots laufen weiter mit. Mit LC-Rolle angemeldet, unter *BiS-Listen → Liste bearbeiten*: Ausgangsliste wählen,
Slots tauschen, Kommentar. Für Heiler hat WoWSims keine Listen, das LC legt sie dort an. Die Mainspec ist die in den
letzten vier Wochen meistgespielte; in der aufgeklappten Spielerzeile lässt sie sich festlegen. Kommentare und Name sind öffentlich.

**Eigene Listen:** Wer auf dem Gilden-Discord ist, kann unter *Meine Liste* seinen Charakter wählen und Slots tauschen, etwa
wegen PvP-Rang oder Beruf, immer mit Begründung. Es gilt die Standardliste, bis das LC die eigene unter *Anfragen* freigibt.
Die erste Freigabe bestätigt auch den Charakter. Jede spätere Änderung braucht eine neue Freigabe, bis dahin gilt die alte
Fassung. Nicht getauschte Slots folgen weiter der Standardliste. Zurück zur Standardliste geht es jederzeit ohne Freigabe.

Öffentlich sind nur freigegebene Listen mit Charakter, Begründung und dem Namen des LC-Mitglieds. Offene Anfragen,
Discord-Namen und Discord-IDs der Spieler sieht nur das LC. Sie sind deshalb nicht in der Sicherung: Nach dem Verlust
der Datenbank wählen die Spieler ihren Charakter neu, freigegebene Listen bleiben erhalten.

Ohne Loot erscheint ein Spieler ab drei Raidtagen in vier Wochen.

**Zugang zu Warcraft Logs (einmalig):** unter [Clients](https://www.warcraftlogs.com/api/clients/) einen Client
anlegen. Im Repo *Settings → Secrets and variables → Actions → New repository secret* zwei Einträge: `WCL_CLIENT_ID` und
`WCL_CLIENT_SECRET`. Dann *Actions → BiS-Daten → Run workflow*. Ohne die beiden bleibt die Ausrüstung auf dem alten Stand.

## LC-Bereich

Unter <https://rocksolid-byd.pages.dev/admin.html> passt das Loot Council alles an: Spieler, Antwort, Slot und Raidgruppe einer Vergabe ändern, Vergaben
löschen oder nachtragen, Raidgruppen und Lootmeister bearbeiten, Raidtage zuordnen, Exporte importieren. Änderungen
sammeln sich unten in der Leiste und gehen mit **Speichern** gemeinsam online.

Hinein kommt, wer auf dem Gilden-Discord die LC-Rolle hat. Rolle entziehen sperrt den Zugang nach etwa einer Minute.
Korrekturen liegen getrennt vom Addon-Bestand. Der Sync überschreibt sie nicht, und das Original lässt sich jederzeit
wiederherstellen. Wer wann was geändert hat, steht im LC-Bereich unter *Verlauf*. **Öffentlich sind** alle Vergaben,
auch gelöschte (nur in den Rohdaten, nicht auf der Seite), und an Korrekturen der Kommentar und der Discord-Name. Verlauf und Sync-Schlüssel sind es nicht.

### Einrichten (einmalig)

GitHub Pages kann keine Anmeldung. Der LC-Bereich läuft deshalb bei Cloudflare Pages (kostenlos), aus demselben Repo.
Die Lootseite gibt es dort ebenfalls, die Adresse bei GitHub bleibt gültig.

1. **Cloudflare-Projekt:** [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) →
   *Create application* → ganz unten *Continue to Pages* (oder *Get started*) → *Import an existing Git repository* →
   `rocksolid` → *Begin setup*. Branch `main`, *Build command* `exit 0`, *Build output directory* `/`. Wichtig ist
   **Pages**, nicht Worker. Ergebnis ist eine Adresse wie `https://<projekt>.pages.dev`. Sie steht
   als `SERVER` in `config.js`.
2. **Discord-App:** [discord.com/developers/applications](https://discord.com/developers/applications) →
   *New Application*. Unter *OAuth2* die *Client ID* und das *Client Secret* holen und als Redirect
   `https://<projekt>.pages.dev/api/callback` eintragen. Ein Bot ist nicht nötig.
3. **IDs:** In Discord *Einstellungen → Erweitert → Entwicklermodus* einschalten. Rechtsklick auf den Server →
   *Server-ID kopieren*. Servereinstellungen → Rollen → Rechtsklick auf die LC-Rolle → *Rollen-ID kopieren*.
4. **Datenbank:** [Storage & databases → D1](https://dash.cloudflare.com/?to=/:account/workers/d1) → *Create database*,
   Name `rocksolid`. Dann im Pages-Projekt *Settings → Bindings → Add → D1 database*, Umgebung **Production**:
   *Variable name* `DB`, Datenbank `rocksolid`.
5. **Einstellungen:** im Cloudflare-Projekt *Settings → Variables and Secrets*, Umgebung **Production**, alle als *Secret*:

   | Name | Wert |
   |---|---|
   | `DISCORD_CLIENT_ID` | Client ID der Discord-App |
   | `DISCORD_CLIENT_SECRET` | Client Secret der Discord-App |
   | `DISCORD_GUILD_ID` | Server-ID |
   | `DISCORD_ROLE_ID` | Rollen-ID, mehrere mit Komma |
   | `SESSION_SECRET` | langer Zufallstext, z. B. aus einem Passwortmanager (mindestens 40 Zeichen) |

6. *Deployments* → beim letzten Eintrag *Retry deployment*. Erst danach gelten die Einstellungen.

7. `/admin.html` öffnen, anmelden, *Bestehende Daten übernehmen*. Das legt die Tabellen an, übernimmt `data/*.json` und
   vergleicht danach jeden Eintrag. Es geht nur einmal und überschreibt nie eine gefüllte Datenbank.

Fehlt etwas, nennt `/admin.html` den Namen der fehlenden Einstellung. Alle Sitzungen sofort beenden: `SESSION_SECRET` ändern.

### Wiederherstellen

- **Falsche Änderung:** im LC-Bereich zurücknehmen, der *Verlauf* zeigt, was passiert ist.
- **Datenbank beschädigt:** D1 lässt sich auf jede Minute der letzten 7 Tage zurücksetzen (*Time Travel*):
  `npx wrangler d1 time-travel restore rocksolid --timestamp=2026-12-23T20:00:00Z`
- **Datenbank weg oder älter als 7 Tage:** neue Datenbank anlegen und verbinden (Schritte 4, 6 und 7). Sie übernimmt die letzte
  Sicherung, ältere stehen in der Git-Historie von `data/`. Verlauf und Sync-Schlüssel sind nicht in der Sicherung,
  Schlüssel also neu erstellen.

Die Sicherung läuft unter *Actions → Datensicherung* und lässt sich dort auch von Hand starten. Schlägt sie fehl, schickt
GitHub eine Mail. Schrumpft der Bestand um mehr als 10 %, bricht sie ab und lässt die alte stehen. GitHub schaltet sie
nach 60 Tagen ohne Änderung im Repo ab; dann dort wieder einschalten.

### Loot von Hand importieren

Nur nötig, wenn der Sync nicht läuft: im Spiel `/rc history` öffnen, Exportformat **JSON** wählen, alles kopieren und
im LC-Bereich unter **Import** einfügen. Der Import ergänzt den Bestand anhand der Vergabe-ID. Doppelte Einträge
entstehen nicht, und ältere Raids bleiben erhalten, auch wenn die Historie im Addon gelöscht wurde.

## Für eine andere Gilde aufsetzen

Jede Gilde betreibt ihre eigene Kopie mit eigener Datenbank und eigenem Discord-Zugang.

1. Repo kopieren (*Use this template* oder Fork) und in `config.js` Gildenname, Adresse, Repo und Warcraft-Logs-Nummer eintragen.
   Die Farbe der Seite ist `--brand` oben in `style.css`.
2. Daten leeren: `data/loot.json` und `data/edits.json`, `data/raids.json`, `data/bis.json` mit `[]` beziehungsweise dreimal `{}`
   füllen, auch `data/armory.json`, und `data/gear.json` mit `{"players": {}}`. Bei einem Fork bleibt der alte Stand in der Git-Historie sichtbar.
3. In `.github/workflows/*.yml` steht das Repo in der Zeile `if:`, in `sync/Loot-Sync.ps1` die Adresse bei `$Site`.
4. Weiter mit [LC-Bereich einrichten](#einrichten-einmalig). Nach der Anmeldung im LC-Bereich zuerst die Raidgruppen anlegen.

Das Addon heißt überall `RocksolidLoot`. Der Name taucht auf der Webseite nicht auf.

## Was wie zählt

| Antwort im Addon | Anzeige | Zählt für Gesamt und Sortierung |
|---|---|---|
| BiS / Best in Slot | BiS (Spalte erscheint mit dem ersten Eintrag) | ja |
| Major Upgrade | Major | ja |
| Minor Upgrade | Minor | ja |
| Offspec/PVP | Offspec | nein |
| Alles andere, z. B. „Offline or RCLootCouncil not installed“ | Sonstige | nein |
| Disenchant, Vendor, Bank, Pass und alle „Award Reasons“ | wird entfernt | – |

Die Zuordnung steht oben in `loot.js`. Loot bis 6 Uhr morgens zählt zum Raid des Vorabends.

Notizen, Votes und ersetzte Ausrüstung aus dem Export werden nicht übernommen, weil
der Lootstand öffentlich ist.

## Entwickeln

```bash
python3 -m http.server
```

```bash
npm test
lua5.1 sync/addon.test.lua   # Addon, braucht Lua
```

Mit LC-Bereich und lokaler Datenbank: `npx wrangler pages dev . --d1 DB=test` samt den Einstellungen von oben als `-b NAME=wert`.

`functions/api/[[path]].js` ist der Server, `store.js` die Datenbank, `council.js` prüft Änderungen im Browser und auf
dem Server. `edit.js` ist der Bearbeiten-Dialog für Lootseite und LC-Bereich. `sync/backup.mjs` schreibt die Sicherung.
`bis.js` vergleicht Ausrüstung und Listen, `bis-page.js` zeigt das an, `sync/bis.mjs` holt die Daten dafür. `session.js` lädt den
Stand und regelt die Anmeldung für beide Seiten. `page.js` setzt den Gildennamen aus `config.js` ein. Alle Farben stehen oben in
`style.css`, dunkel ist Standard, hell schaltet `theme.js` um.

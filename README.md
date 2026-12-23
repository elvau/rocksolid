# Rocksolid Loot

Lootübersicht der WoW-Forever-Gilde Rocksolid. Statische Seite ohne Build-Schritt, Daten aus RCLootCouncil.

## Veröffentlichen (einmalig)

GitHub: *Settings → Pages → Deploy from a branch → `main` / `(root)`*. Die Seite liegt danach unter
<https://elvau.github.io/rocksolid/>.

## Automatischer Sync aus WoW

WoW-Addons dürfen nicht ins Internet. Deshalb arbeiten zwei Teile zusammen: Das Addon `RocksolidLoot` schreibt die
RCLootCouncil-Historie in eine Datei, `Loot-Sync` lädt neue Einträge daraus auf GitHub. Es genügt, wenn eine Person
im Council das laufen hat. Mehrere gleichzeitig stören sich nicht.

**Einrichten (einmalig, Windows)**

1. Dieses Repo herunterladen: *Code → Download ZIP*, entpacken.
2. Den Ordner `sync/RocksolidLoot` nach `World of Warcraft/<Forever-Ordner>/Interface/AddOns/` kopieren, neben `RCLootCouncil`.
3. Auf GitHub einen Token erstellen: *Settings → Developer settings → Fine-grained tokens → Generate new token*.
   *Only select repositories*: `rocksolid`. *Permissions → Contents*: **Read and write**. Sonst nichts.
4. Einloggen, `/rsloot` eingeben.
5. `sync/Loot-Sync.cmd` starten und den Token einfügen. Windows speichert ihn verschlüsselt für dein Benutzerkonto.

**Nach jedem Raid**

`Loot-Sync.cmd` offen haben und `/rsloot` eingeben. Das lädt die Oberfläche neu, denn WoW schreibt die Datei nur bei
`/reload`, Logout und Spielende. Ausloggen reicht also auch. Ein bis zwei Minuten später ist der Loot online.

Es kommen nur neue und geänderte Einträge dazu, Bestand wird nicht gelöscht. Der erste Lauf meldet die vorhandenen
Einträge einmalig als geändert, weil das Addon den Slot anders schreibt. Token ersetzen: `Loot-Sync.cmd -NewToken`.

## Raidgruppen

`data/raids.json` legt fest, welcher Lootmeister (Owner in RCLootCouncil) zu welcher Raidgruppe gehört
(derzeit LC-Micky und LC-Lilly, umbenennbar im LC-Bereich). Der Wochentag spielt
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
alles zusammen. Zuerst steht die Instanz, in der in den letzten vier Wochen am meisten verteilt wurde. Mit ihr öffnet
die Seite.

Setteile haben im Spiel keinen Slot. Die Liste `TOKEN_SLOTS` in `loot.js` ist deshalb bei neuen Instanzen zu ergänzen,
sonst steht dort „Sonstiges“.

## LC-Bereich

Unter <https://rocksolid-byd.pages.dev/admin.html> passt das Loot Council alles an: Spieler, Antwort, Slot und Raidgruppe einer Vergabe ändern, Vergaben
ausblenden oder nachtragen, Raidgruppen und Lootmeister bearbeiten, Raidtage zuordnen, Exporte importieren. Änderungen
sammeln sich unten in der Leiste und gehen mit **Speichern** gemeinsam online.

Hinein kommt, wer auf dem Gilden-Discord die LC-Rolle hat. Rolle entziehen sperrt den Zugang nach etwa einer Minute.
Korrekturen liegen in `data/edits.json`, getrennt vom Addon-Bestand. Der Sync überschreibt sie nicht, und das Original
lässt sich jederzeit wiederherstellen. Wer was geändert hat, steht mit Discord-Namen im Commit und in `edits.json`.
**Beides ist öffentlich**, ebenso der Inhalt ausgeblendeter Vergaben.

### Einrichten (einmalig)

GitHub Pages kann keine Anmeldung. Der LC-Bereich läuft deshalb bei Cloudflare Pages (kostenlos), aus demselben Repo.
Die Lootseite gibt es dort ebenfalls, die Adresse bei GitHub bleibt gültig.

1. **Cloudflare-Projekt:** [Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages) →
   *Create application* → ganz unten *Continue to Pages* (oder *Get started*) → *Import an existing Git repository* →
   `rocksolid` → *Begin setup*. Branch `main`, *Build command* `exit 0`, *Build output directory* `/`. Wichtig ist
   **Pages**, nicht Worker. Ergebnis ist eine Adresse wie `https://<projekt>.pages.dev`. Ändert sie sich, muss sie
   in `index.html` und `admin.js` angepasst werden.
2. **Discord-App:** [discord.com/developers/applications](https://discord.com/developers/applications) →
   *New Application*. Unter *OAuth2* die *Client ID* und das *Client Secret* holen und als Redirect
   `https://<projekt>.pages.dev/api/callback` eintragen. Ein Bot ist nicht nötig.
3. **IDs:** In Discord *Einstellungen → Erweitert → Entwicklermodus* einschalten. Rechtsklick auf den Server →
   *Server-ID kopieren*. Servereinstellungen → Rollen → Rechtsklick auf die LC-Rolle → *Rollen-ID kopieren*.
4. **GitHub-Token:** wie beim Sync (nur `rocksolid`, nur *Contents: Read and write*), aber ein eigener. Läuft er ab,
   schlägt das Speichern fehl und er muss ersetzt werden.
5. **Einstellungen:** im Cloudflare-Projekt *Settings → Variables and Secrets*, Umgebung **Production**, alle als *Secret*:

   | Name | Wert |
   |---|---|
   | `DISCORD_CLIENT_ID` | Client ID der Discord-App |
   | `DISCORD_CLIENT_SECRET` | Client Secret der Discord-App |
   | `DISCORD_GUILD_ID` | Server-ID |
   | `DISCORD_ROLE_ID` | Rollen-ID, mehrere mit Komma |
   | `SESSION_SECRET` | langer Zufallstext, z. B. aus einem Passwortmanager (mindestens 40 Zeichen) |
   | `GITHUB_TOKEN` | Token aus Schritt 4 |

6. *Deployments* → beim letzten Eintrag *Retry deployment*. Erst danach gelten die Einstellungen.

Fehlt etwas, nennt `/admin.html` den Namen der fehlenden Einstellung. Alle Sitzungen sofort beenden: `SESSION_SECRET` ändern.

### Loot von Hand importieren

Nur nötig, wenn der Sync nicht läuft: im Spiel `/rc history` öffnen, Exportformat **JSON** wählen, alles kopieren und
im LC-Bereich unter **Import** einfügen. Der Import ergänzt den Bestand anhand der Vergabe-ID. Doppelte Einträge
entstehen nicht, und ältere Raids bleiben erhalten, auch wenn die Historie im Addon gelöscht wurde.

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
`data/loot.json` öffentlich ist.

## Entwickeln

```bash
python3 -m http.server
```

```bash
npm test
```

`functions/api/[[path]].js` ist der Server des LC-Bereichs, `council.js` prüft Änderungen im Browser und auf dem Server.

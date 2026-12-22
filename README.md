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

## Zwei Raids

`data/raids.json` legt fest, welcher Lootmeister (Owner in RCLootCouncil) zu welchem Raid gehört. Der Wochentag spielt
keine Rolle, Zusatztage im Progress laufen also von allein richtig.

Fällt der Lootmeister aus, erkennt die Seite den Raid an den Spielern. Jeder hat als Stammraid den, in dem er an
den meisten Raidtagen Loot bekommen hat; gelegentliches Aushelfen ändert daran nichts. Mindestens zwei Gewinner müssen
denselben Stammraid haben, und doppelt so viele wie aus dem anderen. Ist es nicht eindeutig, steht der Loot unter „Nicht zugeordnet“.
Über **Raids zuordnen** unten auf der Seite lässt sich jeder Raidtag von Hand festlegen oder ausblenden, etwa bei
Raids mit einer fremden Gilde. Links wie `…/rocksolid/#do-so` öffnen direkt einen Raid.

## Loot von Hand importieren

1. Im Spiel `/rc history` öffnen, Exportformat **JSON** wählen, alles kopieren.
2. Auf der Seite unten rechts **Loot importieren**, einfügen, **Einlesen**.
3. **Daten kopieren**, dann auf GitHub den kompletten Inhalt von `data/loot.json` ersetzen und committen.

Der Import ergänzt den Bestand anhand der Vergabe-ID. Doppelte Einträge entstehen nicht, und ältere Raids
bleiben erhalten, auch wenn die Historie im Addon gelöscht wurde. Im Addon gelöschte Vergaben verschwinden
nur mit der Option „Bisherige Daten ersetzen“.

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

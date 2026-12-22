# Rocksolid Loot

Lootübersicht der WoW-Forever-Gilde Rocksolid. Statische Seite ohne Build-Schritt, Daten aus RCLootCouncil.

## Veröffentlichen (einmalig)

GitHub: *Settings → Pages → Deploy from a branch → `main` / `(root)`*. Die Seite liegt danach unter
<https://elvau.github.io/rocksolid/>.

## Loot aktualisieren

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

Notizen, Votes, Looter und ersetzte Ausrüstung aus dem Export werden beim Import nicht übernommen, weil
`data/loot.json` öffentlich ist.

## Entwickeln

```bash
python3 -m http.server
```

```bash
npm test
```

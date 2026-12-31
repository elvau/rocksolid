<#
  Schickt neue Vergaben aus dem Addon RocksolidLoot an die Lootseite und holt den Stand der Lootseite ins Addon.
  Läuft, bis das Fenster geschlossen wird, und reagiert auf jedes /rsloot, /reload und Ausloggen.

  -Once        einmal abgleichen und beenden
  -NewKey      gespeicherten Schlüssel ersetzen
  -File        Pfad zur RocksolidLoot.lua, falls sie nicht gefunden wird
#>
param(
    [switch]$Once,
    [switch]$NewKey,
    [string]$File,
    [string]$Site = 'https://rocksolid-byd.pages.dev'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$utf8 = New-Object Text.UTF8Encoding $false
$pull = 120 # so oft wird der Stand der Lootseite geholt, in Sekunden
$chunk = 200 # Vergaben je Anfrage, damit der Server mit wenig Rechenzeit auskommt
$configDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RocksolidLoot'
$keyFile = Join-Path $configDir 'key.txt'
$oldTokenFile = Join-Path $configDir 'token.txt' # GitHub-Token früherer Versionen

function Say($text) { Write-Host ("{0:HH:mm:ss}  {1}" -f (Get-Date), $text) }

# Windows verschlüsselt den Schlüssel mit dem Benutzerkonto (DPAPI). Er ist nur auf diesem PC lesbar.
function Get-Key {
    if ($NewKey -or -not (Test-Path $keyFile)) {
        Write-Host "Sync-Schluessel fehlt. Im LC-Bereich unter 'Sync und Import' erstellen: $Site/admin.html#import"
        $secure = Read-Host 'Schluessel einfuegen (Eingabe bleibt unsichtbar)' -AsSecureString
        New-Item -ItemType Directory -Force $configDir | Out-Null
        ConvertFrom-SecureString $secure | Set-Content $keyFile
    }
    $secure = Get-Content $keyFile | ConvertTo-SecureString
    (New-Object Management.Automation.PSCredential 'x', $secure).GetNetworkCredential().Password.Trim()
}

function Find-AddonFile {
    $roots = @(
        Get-ItemProperty 'HKLM:\SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft' -ErrorAction SilentlyContinue |
            ForEach-Object { $_.InstallPath } | Where-Object { $_ } | ForEach-Object { Split-Path $_.TrimEnd('\') }
        "${env:ProgramFiles(x86)}\World of Warcraft"
        Get-PSDrive -PSProvider FileSystem | ForEach-Object { "$($_.Root)World of Warcraft"; "$($_.Root)Games\World of Warcraft" }
    ) | Select-Object -Unique
    $roots | ForEach-Object { Get-ChildItem "$_\*\WTF\Account\*\SavedVariables\RocksolidLoot.lua" -ErrorAction SilentlyContinue } |
        Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName
}

# Jede Vergabe steht als "{\"id\":...}" in einer eigenen Zeile.
function Read-Awards($path) {
    foreach ($line in [IO.File]::ReadAllLines($path, $utf8)) {
        if ($line -match '^\s*(?:\[\d+\] = )?"(\{.*\})",?\s*(?:--.*)?$') {
            $Matches[1] -replace '\\(.)', '$1'
        }
    }
}

function Get-StatusCode($err) {
    if ($err.Exception.PSObject.Properties['Response'] -and $err.Exception.Response) { [int]$err.Exception.Response.StatusCode } else { 0 }
}

# Der Server gleicht anhand der ID ab, was neu oder geändert ist. Entfernt wird nur, was im Addon zu Disenchant wurde.
function Sync-Loot($path, $key) {
    $local = @(Read-Awards $path)
    if (-not $local.Count) { Say 'Noch keine Vergaben in der Addon-Datei.'; return }

    $added = 0; $changed = 0; $removed = 0
    for ($i = 0; $i -lt $local.Count; $i += $chunk) {
        $part = $local[$i..([Math]::Min($i + $chunk, $local.Count) - 1)]
        $result = Invoke-RestMethod "$Site/api/sync" -Method Post -Headers @{ Authorization = "Bearer $key" } `
            -ContentType 'application/json; charset=utf-8' -Body $utf8.GetBytes('[' + ($part -join ',') + ']')
        # Ohne diese Zahlen hat nicht unser Server geantwortet.
        if ($null -eq $result.total) { throw 'Unerwartete Antwort der Lootseite.' }
        $added += $result.added; $changed += $result.changed; $removed += $result.removed
    }
    if ($added + $changed + $removed) {
        Say "Hochgeladen: $added neu, $changed geaendert, $removed entfernt. Sofort auf der Webseite."
    } else {
        Say "Alles aktuell ($($result.total) Items)."
    }
    if (Test-Path $oldTokenFile) {
        Remove-Item $oldTokenFile
        Say 'Der alte GitHub-Token wurde von diesem PC entfernt. Bitte auch auf GitHub loeschen: https://github.com/settings/personal-access-tokens'
    }
}

# Legt den Stand der Lootseite als Web.lua in den Addon-Ordner. WoW liest die Datei beim Einloggen und bei /reload.
# Der Text landet nur als Zeichenkette in der Datei, nie als Code.
function Get-WebLoot($path) {
    $game = $path
    1..5 | ForEach-Object { $game = Split-Path $game } # <Spiel>\WTF\Account\<Konto>\SavedVariables\RocksolidLoot.lua
    $target = Join-Path $game 'Interface\AddOns\RocksolidLoot\Web.lua'
    if (-not (Test-Path $target)) { throw "Das Addon RocksolidLoot ist veraltet, Web.lua fehlt. Neue Version kopieren und WoW neu starten." }
    $text = [string](Invoke-WebRequest "$Site/api/addon" -UseBasicParsing).Content
    $lines = $text.Split("`n")
    if ($lines[0] -ne "rocksolid`t1`t$($lines.Count - 1)") { throw 'Unerwartete Antwort der Lootseite.' }

    $safe = ($text -replace "[^\P{Cc}`t`n]", '').Replace('\', '\\').Replace('"', '\"').Replace("`n", '\n')
    $content = "-- Von Loot-Sync geschrieben, nicht von Hand aendern.`nRocksolidLootWeb = `"$safe`"`n"
    if ([IO.File]::ReadAllText($target, $utf8) -ceq $content) { return }
    [IO.File]::WriteAllText("$target.neu", $content, $utf8)
    Move-Item "$target.neu" $target -Force
    Say "Von der Webseite geholt: $($lines.Count - 1) Vergaben. Im Spiel nach dem naechsten /rsloot, /reload oder Einloggen."
}

$key = Get-Key
if (-not $File) { $File = Find-AddonFile }
if (-not $File -or -not (Test-Path $File)) {
    throw 'RocksolidLoot.lua nicht gefunden. Addon installieren, einloggen, /rsloot eingeben und neu starten. Sonst Pfad mit -File angeben.'
}
Say "Datei: $File"

$seen = $null
$failed = $null
$pullFailed = $null
$nextPull = [DateTime]::MinValue
while ($true) {
    try {
        $stamp = (Get-Item $File).LastWriteTimeUtc
        if ($stamp -ne $seen) {
            Sync-Loot $File $key
            $seen = $stamp
            $failed = $null
            $nextPull = [DateTime]::MinValue # was gerade hochkam, gleich mit zurückholen
        }
    } catch {
        if ($Once) { throw }
        $code = Get-StatusCode $_
        $message = if ($code -eq 401) { "Schluessel unbekannt oder gesperrt. Neuen setzen mit: Loot-Sync.cmd -NewKey" }
            elseif ($code -eq 503) { 'Die Datenbank der Lootseite ist noch nicht eingerichtet.' }
            elseif ($code) { "Lootseite antwortet mit HTTP $code. Neuer Versuch in einer Minute." }
            else { $_.Exception.Message }
        if ($message -ne $failed) { Say "Fehler: $message"; $failed = $message }
        Start-Sleep 50
    }
    if ((Get-Date) -ge $nextPull) {
        $nextPull = (Get-Date).AddSeconds($pull)
        try {
            Get-WebLoot $File
            $pullFailed = $null
        } catch {
            if ($Once) { throw }
            if ($_.Exception.Message -ne $pullFailed) { $pullFailed = $_.Exception.Message; Say "Stand der Webseite nicht geholt: $pullFailed" }
        }
    }
    if ($Once) { break }
    Start-Sleep 10
}

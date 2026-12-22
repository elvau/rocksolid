<#
  Lädt neue Vergaben aus dem Addon RocksolidLoot nach data/loot.json auf GitHub.
  Läuft, bis das Fenster geschlossen wird, und reagiert auf jedes /rsloot, /reload und Ausloggen.

  -Once        einmal abgleichen und beenden
  -NewToken    gespeicherten GitHub-Token ersetzen
  -File        Pfad zur RocksolidLoot.lua, falls sie nicht gefunden wird
#>
param(
    [switch]$Once,
    [switch]$NewToken,
    [string]$File,
    [string]$Repo = 'elvau/rocksolid',
    [string]$Branch = 'main',
    [string]$Api = 'https://api.github.com'
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$utf8 = New-Object Text.UTF8Encoding $false
$dataPath = 'data/loot.json'
$configDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RocksolidLoot'
$tokenFile = Join-Path $configDir 'token.txt'

function Say($text) { Write-Host ("{0:HH:mm:ss}  {1}" -f (Get-Date), $text) }

# Windows verschlüsselt den Token mit dem Benutzerkonto (DPAPI). Er ist nur auf diesem PC lesbar.
function Get-Token {
    if ($NewToken -or -not (Test-Path $tokenFile)) {
        Write-Host "GitHub-Token fehlt. Anleitung: README, Abschnitt 'Automatischer Sync'."
        $secure = Read-Host 'Token einfuegen (Eingabe bleibt unsichtbar)' -AsSecureString
        New-Item -ItemType Directory -Force $configDir | Out-Null
        ConvertFrom-SecureString $secure | Set-Content $tokenFile
    }
    $secure = Get-Content $tokenFile | ConvertTo-SecureString
    (New-Object Management.Automation.PSCredential 'x', $secure).GetNetworkCredential().Password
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

function Sync-Loot($path, $token) {
    $headers = @{ Authorization = "Bearer $token"; Accept = 'application/vnd.github+json'; 'User-Agent' = 'loot-sync' }
    $url = "$Api/repos/$Repo/contents/$dataPath"
    $local = @(Read-Awards $path)
    if (-not $local.Count) { Say 'Noch keine Vergaben in der Addon-Datei.'; return }

    $sha = $null
    $old = "[]"
    try {
        $remote = Invoke-RestMethod "${url}?ref=$Branch" -Headers $headers
        $sha = $remote.sha
        if ($remote.size -gt 0 -and -not $remote.content) { throw 'loot.json ist zu gross fuer die GitHub-API. Nichts geaendert.' }
        $old = $utf8.GetString([Convert]::FromBase64String(($remote.content -replace '\s', ''))).TrimStart([char]0xFEFF)
    } catch {
        if ((Get-StatusCode $_) -ne 404) { throw }
        # 404 kommt auch bei fehlendem Zugriff. Nur wenn der Branch lesbar ist, fehlt wirklich bloss die Datei.
        Invoke-RestMethod "$Api/repos/$Repo/branches/$Branch" -Headers $headers | Out-Null
    }

    $awards = @{}
    foreach ($line in $old -split "`n") {
        if ($line -match '^\s*(\{"id":"([^"]+)".*\}),?\s*$') { $awards[$Matches[2]] = $Matches[1] }
    }
    # Sicherung: Lieber abbrechen als Bestand verlieren, wenn das Dateiformat unerwartet ist.
    $parsed = ConvertFrom-Json $old
    $expected = @($parsed | Where-Object { $_ }).Count
    if ($awards.Count -ne $expected) {
        throw "loot.json hat ein unerwartetes Format ($($awards.Count) von $expected Eintraegen lesbar). Bitte einmal ueber 'Loot importieren' auf der Webseite neu speichern."
    }

    $added = 0; $changed = 0; $removed = 0
    foreach ($line in $local) {
        if ($line -notmatch '^\{"id":"([^"]+)"') { continue }
        $id = $Matches[1]
        if ($line.EndsWith('"isAwardReason":true}')) {
            if ($awards.ContainsKey($id)) { $awards.Remove($id); $removed++ }
        } elseif (-not $awards.ContainsKey($id)) {
            $awards[$id] = $line; $added++
        } elseif ($awards[$id] -cne $line) {
            $awards[$id] = $line; $changed++
        }
    }
    if (-not ($added + $changed + $removed)) { Say "Alles aktuell ($($awards.Count) Items)."; return }

    # Die ID beginnt mit der Serverzeit, sortiert also chronologisch.
    $sorted = $awards.GetEnumerator() |
        Sort-Object { [long]($_.Key -split '-')[0] }, { [int]($_.Key -split '-')[1] } -Descending | ForEach-Object { $_.Value }
    $new = "[`n" + ($sorted -join ",`n") + "`n]`n"
    ConvertFrom-Json $new | Out-Null
    $body = @{
        message = "Loot-Sync: $added neu, $changed geaendert, $removed entfernt"
        content = [Convert]::ToBase64String($utf8.GetBytes($new))
        branch  = $Branch
    }
    if ($sha) { $body.sha = $sha }
    Invoke-RestMethod $url -Method Put -Headers $headers -ContentType 'application/json' -Body (ConvertTo-Json $body) | Out-Null
    Say "Hochgeladen: $added neu, $changed geaendert, $removed entfernt. In ein bis zwei Minuten auf der Webseite."
}

$token = Get-Token
if (-not $File) { $File = Find-AddonFile }
if (-not $File -or -not (Test-Path $File)) {
    throw 'RocksolidLoot.lua nicht gefunden. Addon installieren, einloggen, /rsloot eingeben und neu starten. Sonst Pfad mit -File angeben.'
}
Say "Datei: $File"

$seen = $null
$failed = $null
while ($true) {
    try {
        $stamp = (Get-Item $File).LastWriteTimeUtc
        if ($stamp -ne $seen) {
            try { Sync-Loot $File $token }
            catch {
                # Jemand anderes hat gleichzeitig gespeichert: mit dem neuen Stand noch einmal.
                if ((Get-StatusCode $_) -ne 409) { throw }
                Sync-Loot $File $token
            }
            $seen = $stamp
            $failed = $null
        }
    } catch {
        if ($Once) { throw }
        $code = Get-StatusCode $_
        $message = if ($code -in 401, 403, 404) { "GitHub lehnt ab (HTTP $code). Token abgelaufen oder ohne Schreibrecht? Neu setzen mit: Loot-Sync.cmd -NewToken" } else { $_.Exception.Message }
        if ($message -ne $failed) { Say "Fehler: $message"; $failed = $message }
        Start-Sleep 50
    }
    if ($Once) { break }
    Start-Sleep 10
}

# Disposable GitHub-hosted Windows VM only. Never install over a local user's copy.
param([Parameter(Mandatory)][string]$Setup)
$ErrorActionPreference = "Stop"
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_ENVIRONMENT -ne 'github-hosted') { throw 'Hosted runner required' }
$base = Join-Path $env:LOCALAPPDATA 'Foliette'
if (Test-Path -LiteralPath $base) { throw 'Pre-existing installation' }
$classes = 'HKCU:\Software\Classes'
$types = '.md','.markdown','.mdx'
function Read-FolietteDefaults {
  foreach ($ext in $types) {
    $user = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$ext\UserChoice"
    "$ext|$(Get-ItemPropertyValue -LiteralPath $user -Name ProgId -ErrorAction SilentlyContinue)|$((Get-Item -LiteralPath "$classes\$ext" -ErrorAction SilentlyContinue) | ForEach-Object {$_.GetValue('')})"
  }
}
function Invoke-FolietteSetup([string]$Path) {
  $p = Start-Process -FilePath $Path -ArgumentList '/S' -PassThru -Wait -WindowStyle Hidden
  if ($p.ExitCode -ne 0) { throw "Setup returned $($p.ExitCode)" }
}
$before = (Read-FolietteDefaults) -join ','
$uninstall = Join-Path $base 'uninstall.exe'
$doc = Join-Path $base 'user-document.md'
$side = "$doc.review.json"
Invoke-FolietteSetup $Setup
Set-Content -LiteralPath $doc -Value 'preserve'
Set-Content -LiteralPath $side -Value '{"version":1,"items":[]}'
Invoke-FolietteSetup $Setup
$prog = 'app.foliette.reader.Markdown'
$keys = @("$classes\$prog\shell\open\command", "$classes\Directory\shell\app.foliette.reader\command")
foreach ($ext in $types) {
  $keys += "$classes\SystemFileAssociations\$ext\shell\app.foliette.reader\command"
  if ((Get-Item "$classes\$ext\OpenWithProgids").GetValueNames() -notcontains $prog) { throw "Not offered: $ext" }
}
foreach ($key in $keys) {
  if ((Get-Item $key).GetValue('') -ne ('"'+$base+'\foliette.exe" "%1"')) { throw $key }
}
if ($before -ne ((Read-FolietteDefaults) -join ',')) { throw 'Default association changed' }
Invoke-FolietteSetup $uninstall
foreach ($key in $keys) { if (Test-Path $key) { throw "残留 $key" } }
foreach ($ext in $types) {
  $key=Get-Item "$classes\$ext\OpenWithProgids" -ErrorAction SilentlyContinue
  if ($key -and $key.GetValueNames() -contains $prog) { throw "OpenWith $ext" }
}
if ($before -ne ((Read-FolietteDefaults) -join ',')) { throw 'Default association changed' }
if ((Get-Content -LiteralPath $doc) -ne 'preserve' -or (Get-Content -LiteralPath $side) -ne '{"version":1,"items":[]}') { throw "User data changed" }

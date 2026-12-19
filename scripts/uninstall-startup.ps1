$ErrorActionPreference = 'Stop'

$StartupDir = [Environment]::GetFolderPath('Startup')
$ShortcutPath = Join-Path $StartupDir 'DiscordSpotifyLyrics.lnk'

if (Test-Path $ShortcutPath) {
    Remove-Item $ShortcutPath -Force
    Write-Host "Removed Startup shortcut: $ShortcutPath"
} else {
    Write-Host "Startup shortcut not found (already disabled)."
}

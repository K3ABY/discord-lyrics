$ProjectDir = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$Target = Join-Path $ProjectDir 'src\index.js'

$procs = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -and $_.CommandLine.Contains($Target) }

if (-not $procs) {
    Write-Host "No background Discord Spotify Lyrics process found."
    exit 0
}

foreach ($p in $procs) {
    Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    Write-Host "Stopped background process (PID: $($p.ProcessId))"
}

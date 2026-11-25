# Start L12 with the user-local Node at %USERPROFILE%\.local\nodejs.
# No admin rights and no Program Files install.
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$NodeDir = Join-Path $env:USERPROFILE ".local\nodejs"
$Python = Join-Path $Root ".venv\Scripts\python.exe"

if (-not (Test-Path (Join-Path $NodeDir "node.exe"))) {
    throw "Portable Node not found at $NodeDir. Extract the Windows x64 zip from https://nodejs.org/dist/ into that folder."
}
if (-not (Test-Path $Python)) {
    throw "Python venv missing at $Python. From the repo root: python -m venv .venv; .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt"
}

$env:Path = "$NodeDir;" + $env:Path
$env:API_PROXY = "http://127.0.0.1:8000"

function Listening($port) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue
    return [bool]$conns
}

if (-not (Listening 8000)) {
    Start-Process -FilePath $Python -ArgumentList "-m","uvicorn","app.main:app","--reload","--host","127.0.0.1","--port","8000" -WorkingDirectory (Join-Path $Root "backend") -WindowStyle Minimized
}

if (-not (Listening 3000)) {
    Start-Process -FilePath (Join-Path $NodeDir "npm.cmd") -ArgumentList "run","dev" -WorkingDirectory (Join-Path $Root "frontend") -WindowStyle Minimized
}

# Prometheus keeps sensor history. The UI on 9090 opens on the live series.
# 443 and 8020 stay untouched.
if (-not (Listening 9090)) {
    $docker = Get-Command docker -ErrorAction SilentlyContinue
    $prom = Join-Path $env:USERPROFILE ".local\prometheus\prometheus.exe"
    if ($docker) {
        docker compose -f (Join-Path $Root "docker-compose.dev.yml") up -d prometheus
    } elseif (Test-Path $prom) {
        $promDir = Split-Path $prom
        New-Item -ItemType Directory -Force -Path (Join-Path $promDir "data") | Out-Null
        if (-not (Listening 9091)) {
            Start-Process -FilePath $prom -WorkingDirectory $promDir -WindowStyle Minimized -ArgumentList @(
                "--config.file=$(Join-Path $Root 'deploy\prometheus.yml')",
                "--storage.tsdb.path=$(Join-Path $promDir 'data')",
                "--storage.tsdb.retention.time=15d",
                "--web.listen-address=127.0.0.1:9091"
            )
        }
        Start-Process -FilePath $Python -ArgumentList (Join-Path $Root "deploy\prom_front.py") -WorkingDirectory $Root -WindowStyle Minimized
    } else {
        Write-Host "Prometheus not started. Install it under $prom or start Docker. Graphs keep using the local samples."
    }
}

Write-Host "UI  http://localhost:3000"
Write-Host "API http://localhost:8000/docs"
Write-Host "login test@test / test"

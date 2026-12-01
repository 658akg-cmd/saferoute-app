param(
  [string]$SourcePath = "D:\SWE\saferoute_phase2\data\processed\all_safety_infrastructure.geojson"
)

$ErrorActionPreference = "Stop"
$DestDir = Join-Path $PSScriptRoot "server\data\processed"
$DestPath = Join-Path $DestDir "all_safety_infrastructure.geojson"

if (-not (Test-Path $SourcePath)) {
  Write-Host "ERROR: Phase 2 GeoJSON not found at: $SourcePath" -ForegroundColor Red
  Write-Host "Pass your file path explicitly, e.g.:" -ForegroundColor Yellow
  Write-Host "  .\copy-phase2-data.ps1 -SourcePath 'C:\path\to\all_safety_infrastructure.geojson'" -ForegroundColor Yellow
  exit 1
}

New-Item -ItemType Directory -Force -Path $DestDir | Out-Null
Copy-Item -Path $SourcePath -Destination $DestPath -Force

# Validate JSON & feature count
$geojson = Get-Content -Path $DestPath -Raw | ConvertFrom-Json
if ($geojson.type -ne "FeatureCollection" -or -not $geojson.features) {
  Write-Host "ERROR: Copied file is not a valid GeoJSON FeatureCollection." -ForegroundColor Red
  exit 1
}

Write-Host "SUCCESS: Phase 2 GeoJSON copied and verified!" -ForegroundColor Green
Write-Host "Destination: $DestPath"
Write-Host "Features loaded: $($geojson.features.Count)"
Write-Host "Next: run 'cd server; npm start' and verify http://localhost:3000/api/health shows infrastructureGeojson: true"

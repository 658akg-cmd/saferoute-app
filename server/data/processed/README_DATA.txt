Place your Phase 2 OpenStreetMap safety infrastructure file here:
  server/data/processed/all_safety_infrastructure.geojson

Quickest way on Windows PowerShell (from SafeRoute-Final root folder):
  .\copy-phase2-data.ps1

Once placed, restart the server and open http://localhost:3000/api/health —
"infrastructureGeojson" will automatically become true.

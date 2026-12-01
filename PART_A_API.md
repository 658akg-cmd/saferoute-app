# SafeRoute Backend: Part A API (geocoding, routing, health)

All responses are JSON.
Success: `{ "success": true, "data": {...}, "message": "..." }`
Failure: `{ "success": false, "code": "MACHINE_CODE", "message": "Readable text" }`

Base URL (local): `http://localhost:3000`

---
## GET /api/health
Purpose: check the server is running. Params: none.
200: `{ "success": true, "data": { "status": "ok" }, "message": "Server is running" }`

---
## GET /api/geocode
Purpose: convert a place name into coordinates (Nominatim, cached and throttled).

| Query param | Required | Notes |
|---|---|---|
| `q` | yes | Place name, 1 to 200 characters (`query` also accepted) |

Example: `GET /api/geocode?q=Cubbon Park`

200:
```json
{
  "success": true,
  "data": {
    "query": "Cubbon Park",
    "count": 2,
    "best": { "lat": 12.9763, "lon": 77.5929, "displayName": "...", "type": "park", "category": "leisure", "withinPilotArea": true },
    "results": [ { "...same fields..." } ],
    "cached": false
  },
  "message": "Location found"
}
```
Errors:
| Status | code | When |
|---|---|---|
| 400 | EMPTY_QUERY | missing or blank `q` |
| 400 | INVALID_QUERY | not text, too long, or no letters/numbers |
| 404 | NO_RESULTS | Nominatim found nothing |
| 429 | RATE_LIMITED / TOO_MANY_REQUESTS | too many requests |
| 502 | GEOCODER_ERROR / UPSTREAM_UNREACHABLE / INVALID_UPSTREAM_RESPONSE | Nominatim problem |
| 504 | UPSTREAM_TIMEOUT | Nominatim too slow |

---
## POST /api/route
Purpose: generate a pedestrian route and attach a safety summary (combined API).

Body (`lng` is accepted instead of `lon`):
```json
{ "origin": { "lat": 12.9716, "lon": 77.5946 }, "destination": { "lat": 12.9784, "lon": 77.6408 } }
```
200:
```json
{
  "success": true,
  "data": {
    "origin": { "lat": 12.9716, "lon": 77.5946, "withinPilotArea": true },
    "destination": { "lat": 12.9784, "lon": 77.6408, "withinPilotArea": true },
    "mode": "pedestrian",
    "distanceMeters": 1200,
    "durationSeconds": 900,
    "geometry": { "type": "LineString", "coordinates": [[77.5946, 12.9716], "... [lon, lat] ..."] },
    "steps": [ { "instruction": "Walk east.", "distanceMeters": 1200, "durationSeconds": 900 } ],
    "safety": {
      "availableData": false,
      "status": "insufficient_data",
      "totalReports": 0,
      "categories": {},
      "reports": [],
      "assessment": null,
      "dataLimitations": "No data does not mean this route is safe."
    }
  },
  "message": "Route generated"
}
```
Frontend note: Leaflet wants `[lat, lon]`. Convert with `coordinates.map(([lon, lat]) => [lat, lon])`.

Errors:
| Status | code | When |
|---|---|---|
| 400 | INVALID_BODY / MALFORMED_JSON | body missing or not valid JSON |
| 400 | MISSING_FIELD | origin or destination missing |
| 400 | INVALID_COORDINATES | not numbers, or out of range (lat -90..90, lon -180..180) |
| 400 | SAME_LOCATION | origin equals destination |
| 404 | NO_ROUTE | no walking route exists |
| 413 | PAYLOAD_TOO_LARGE | body over 10 KB |
| 422 | LOCATION_NOT_ROUTABLE | point too far from any walkable path |
| 429 | RATE_LIMITED | over 30 route requests per minute |
| 502 | ROUTING_ERROR / UPSTREAM_UNREACHABLE / INVALID_UPSTREAM_RESPONSE | Valhalla problem |
| 504 | UPSTREAM_TIMEOUT | Valhalla too slow |

The route is still returned if safety analysis fails: `safety.status` becomes `"unavailable"`.

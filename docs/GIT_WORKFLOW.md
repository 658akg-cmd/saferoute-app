# Clean Git Commit Workflow (Avoid "Add files via upload")

Uploading files through the GitHub web UI creates a single `"Add files via upload"` commit, which makes it difficult for examiners or reviewers to trace architecture and engineering decisions.

Use local `git` CLI commits grouped by subsystem instead:

```bash
git init
git checkout -b main

# 1. Repository config, ignore rules & deployment manifest
git add .gitignore render.yaml README.md README_SAFETY_MODULE.md PART_A_API.md docs/
git commit -m "chore: add project docs, scoring methodology, gitignore, and Render config"

# 2. Backend core, routing, geocoding & weather/news services
git add server/package.json server/package-lock.json server/config.js server/server.js \
        server/controllers/ server/middleware/ server/utils/ \
        server/services/routingService.js server/services/geocodingService.js \
        server/services/weatherService.js server/services/newsService.js
git commit -m "feat(server): add pedestrian routing, geocoding, weather, and news services"

# 3. Safety scoring engine, infrastructure dataset & route comparison
git add server/safety_module/ server/data/ \
        server/services/safetyService.js server/services/partBSafetyService.js \
        server/services/routeComparisonService.js server/services/verificationService.js
git commit -m "feat(safety): add segment-level safety scoring, decay verification, and route comparison"

# 4. Community reports, database persistence, rate limiting & SOS routes
git add server/database/schema.sql server/database/db.js \
        server/routes/ server/services/reportService.js server/services/cryptoService.js \
        server/services/authService.js
git commit -m "feat(reports): add community reporting, flag moderation, owner delete tokens, and SOS API"

# 5. Automated backend test suite
git add server/test/
git commit -m "test(server): add unit and integration tests for routing, scoring, weather, and reports"

# 6. Modular frontend PWA, 3D map & offline service worker
git add frontend/
git commit -m "feat(frontend): add modular MapLibre 3D UI, report location picker, and offline PWA cache"

# Push to GitHub
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

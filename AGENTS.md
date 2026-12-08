# Project Rules: JGM Industries FieldForce Tracker (https://track.jgmindustries.in)

## Architecture & Single-Service Deployment
- **Production Domain:** `https://track.jgmindustries.in` (deployed as an isolated service on Railway; serves `/dashboard/dist` at `/`, REST/Socket.io at `/api` and `/socket.io`, health check at `/health`, and signed Android APK at `/download`).
- **Monorepo Layout:**
  - `/server`: Node.js, Express, Socket.io, Mongoose, `@turf/turf`, `firebase-admin`, `cloudinary`, `xlsx`.
  - `/dashboard`: React (Vite), Tailwind CSS, `react-leaflet`, `leaflet-draw`, `socket.io-client`.
  - `/mobile`: React Native (Expo Android Development Build), `expo-location`, `expo-task-manager`, `expo-sqlite`, `expo-camera`, `expo-image-manipulator`, `expo-intent-launcher`, `expo-notifications`.

## Zero-Fault Engineering Rules
1. **Timezone Lock:** Format all `daily_summaries` dates (`YYYY-MM-DD`) strictly in `Asia/Kolkata` (`Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' })`).
2. **HTTP-In / Socket-Out Telemetry:** `/mobile` sends background GPS batches via `POST /api/locations/batch` over HTTPS. `/server` sorts incoming batch points by `recordedAt` ascending, deduplicates any point with `recordedAt <= lastValidPoint.timestamp`, updates `activeAgents` RAM, checks `@turf/turf` `booleanPointInPolygon` geofences, increments anti-drift Haversine distance (`accuracy <= 35`m, displacement `>= 15`m, speed `<= 120` km/h), and emits `guider:agent_moved` to Socket.io room `guider_${guiderId}`.
3. **Batching, TTL & Crash Safety:** Flush `location_logs` to MongoDB via `insertMany()` every 30 seconds. Set a 60-day TTL index (`5184000`s) on `location_logs.recordedAt` and 90-day TTL on `messages.createdAt`. Register `SIGTERM` graceful flush and hydrate `activeAgents` from today's active `daily_summaries` on server boot.
4. **Punch-Out OSRM Mileage with Fallback:** On Punch-Out, downsample shift coordinates to `<= 80` points and query `https://router.project-osrm.org/match/v1/driving/...` to save `roadSnappedKm`; wrap in `try/catch` falling back to `liveDistanceMeters / 1000` on timeout/error.
5. **Android Safeguards & Zero Paid Maps:** Use Leaflet + OpenStreetMap on `/dashboard` and Google Maps deep-link (`https://www.google.com/maps/dir/?api=1&destination=LAT,LNG`) on `/mobile`. Compress check-in camera photos via `expo-image-manipulator` (`width: 1024`, `compress: 0.65`) before Cloudinary upload. Serve `/server/public/jgm-agent.apk` at `GET /download` with `Content-Type: application/vnd.android.package-archive`.

## Two-Account Git, Release & Deployment Workflow
- **Main Source Repo (`origin`):** `https://github.com/Manindra-Roy/fieldpulse-tracker.git` — primary development repository (`main` branch tracks `origin/main`; git release tags push cleanly here).
- **Deploy & Releases Fork (`deploy`):** `https://github.com/ManindraRoy/fieldpulse-tracker.git` — forked repository connected to **Railway** production deployments and **GitHub Releases**. Local Git credentials belong to `Manindra-Roy`, so direct `git push deploy` is rejected (`permission denied`); push code and tags to `origin` (`Manindra-Roy`), then sync `ManindraRoy` via GitHub's **Sync fork → Update branch** and create releases in the `ManindraRoy` GitHub Releases UI.
- **Permanent APK Download URL:** Railway serves `APK_DOWNLOAD_URL=https://github.com/ManindraRoy/fieldpulse-tracker/releases/latest/download/jgm-agent.apk` for `$0` Railway egress. Always attach the signed APK as `jgm-agent.apk` and mark the `ManindraRoy` GitHub Release as **Latest** (with changelog links pointing to `https://github.com/ManindraRoy/fieldpulse-tracker/compare/...`).
- **Release Order Rule (Build APK Before Bumping Server Version):**
  1. Build the signed Android APK via **Expo EAS Cloud Build** (`cd mobile && npx eas-cli build --platform android --profile production`) — preserves the remote EAS signing keystore for in-place upgrades and compiles Hermes bytecode on Linux (Windows Device Guard blocks local `hermesc.exe`).
  2. Download the signed APK to `/server/public/jgm-agent.apk` and publish the `ManindraRoy/fieldpulse-tracker` GitHub Release (marked Latest) **before** deploying bumped `LATEST_APP_VERSION` / `LATEST_APP_VERSION_CODE` defaults to Railway, so active phones never receive an update prompt pointing to an older APK.
  3. Push code and release tags to `origin` (`Manindra-Roy`) first, then sync the `ManindraRoy` fork on GitHub to trigger the Railway production deploy.

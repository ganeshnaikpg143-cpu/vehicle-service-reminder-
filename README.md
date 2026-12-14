# ServiceTrack — Vehicle Service Reminder System

College mini project for Project Management with Git (1BCSL307). ServiceTrack is a mobile-first installable web app (PWA) for vehicle maintenance. It has no login, and all clients of one server share its database.

## Run locally

Install Node.js 22 LTS (recommended; Node 20 also supported). From the completed, merged project folder run one command at a time:

```sh
npm install
npm run verify
npm start
```

Open http://localhost:3000. Stop with Ctrl+C. On Windows use `start.bat` or on Mac/Linux use `sh start.sh` to install and start. `npm install` creates `package-lock.json`; the lead should commit it as part of setup. If native SQLite installation fails, check your Node version and the npm error; a supported prebuilt binary or local C++ build toolchain is required.

## Features

- Today dashboard with service completion ring and due/upcoming counts.
- Garage: create, edit and delete vehicles, registration and odometer reading.
- Date/time or mileage-based reminders: add, edit, pause, resume, delete, complete.
- Optional recurring services: new reminder based on completion date and/or current odometer.
- Completed history with six-month service chart and summary counts.
- Light/dark theme, in-app sound after user interaction, optional web-push and PWA app shell.

## Demo steps

1. Add a vehicle with 10,000 km on its odometer.
2. Create an engine oil change due at 10,500 km, with a repeat interval of 5,000 km.
3. Update the vehicle odometer to 10,500 km. The reminder becomes due.
4. Mark it serviced. History shows the completed service and a new reminder appears at 15,500 km.
5. Create a date-based service due in the next minute. In Settings, enable the in-app alarm and leave the page open. The app refreshes every 15 seconds.
6. If supported, enable push notifications. The running server checks due reminders every 30 seconds. Push requires a browser that supports Web Push, internet access to the push provider, and HTTPS or localhost. Notification delivery is best-effort, not a guaranteed safety alert.
7. Install using the browser's app installation menu. The app shell can open offline; viewing fresh data and editing require the running server.

## Git team split

| Member | Branch | Ownership |
|---|---|---|
| 1 | main | package.json, generated package-lock.json, server.js, README.md, .gitignore, start.sh, start.bat, scripts/verify.js, data/.gitkeep |
| 2 | feature/database | src/db.js |
| 3 | feature/reminders-pwa | src/push.js, public/sw.js, public/manifest.webmanifest, public/icons/ (five PNG files) |
| 4 | feature/ui-theme | public/index.html, public/css/styles.css |
| 5 | feature/app-logic | public/js/app.js |

The lead creates the repository and commits member 1's files. Each other member clones it into a separate folder, creates their branch, copies only their assigned files, commits, fetches, rebases on origin/main, and pushes their own branch. Merge the four branches into main using `git merge --no-ff origin/feature/... -m "..."` after all are pushed. Do not force push. Do not commit the SQLite data, node_modules, or individual READ-ME-FIRST.txt instructions.

## Architecture

Express serves the frontend and JSON API. `src/db.js` owns SQLite schema, validation and transactions; `src/push.js` handles VAPID keys, subscriptions and scheduled delivery; `public/js/app.js` handles interface and API operations. Database and generated push keys are stored in `data/vehicle-service.sqlite` (ignored by Git). Deleting a vehicle also deletes all its reminders and history.

Default bind: 127.0.0.1:3000. The localhost address on a phone points to the phone itself, not the laptop. For another device, a trusted HTTPS deployment or tunnel is required for PWA and push features. Do not expose this no-login project publicly: anyone who can access it can read or modify the shared data. HOST, PORT, DATA_DIR and VAPID_SUBJECT are optional environment variables. This is a college demonstration, not a production maintenance or safety system.

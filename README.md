# Gym Log

A personal, offline workout log for iPhone, rebuilt from the FitNotes workflow with a few changes:

- **Gym per workout** (e.g. MG, Bay, or any gym you add), so the same machine number at two gyms never gets mixed up. History filters by exercise × gym × variation, and "last time" numbers come from the same gym.
- **Variation tags** in place of RPE. A set can carry several (e.g. BB + Rest-pause); pick from tags used before or add new ones. History filters combine tags (BB and Rest-pause = sets that had both).
- **Add your own exercises** from the Exercises tab or while adding to a workout: name, what you log (weight and reps, reps, time, distance), kg/lbs or machine reading, category.
- **Workout clock** in the top bar: time since the workout started. Tap it to jump back to the workout.
- **Working kg/lbs switch** (1 kg = 2.205 lbs). Pneumatic machine readings (Keiser) are never converted.
- **True dark mode**, no training-volume maths.

## Privacy

There is no server and no account. Workouts are stored on the phone (IndexedDB) and only leave it when you save a backup. **This repository holds code only. Workout data and backups are never committed** (see `.gitignore`).

## Install on iPhone

1. Open the site in Safari.
2. Tap Share → **Add to Home Screen**.
3. Open it from the Home Screen icon. It now works offline.
4. Settings → **Restore from backup** to load your data.

## Files

| File | What it does |
|---|---|
| `index.html` | Page layout and styles |
| `app.js` | The app: logging, history, units, backups |
| `sw.js` | Offline support (caches the app files, not your data) |
| `manifest.webmanifest`, `icon-*.png` | Home Screen name and icon |

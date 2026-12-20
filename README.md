# Tally Up

Split group expenses and settle up.

Built with [finewire](https://github.com/KiranMantha/finewire). Offline-first: changes are saved in the browser and synced when the server answers.

```bash
npm install
npm run dev      # data in db.json
npm test
npm run build && npm run preview   # offline support works only in the built app
```

## Deploy to Vercel

1. Import the project into Vercel (framework preset: Vite).
2. Storage → create a Blob store with **public** access and connect it to the project.
3. Deploy. Data is stored as `splitwise/<group id>.json`.

There is no login: anyone with the URL can read and change everything.

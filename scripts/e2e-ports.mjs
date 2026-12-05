// Ports for the e2e stack (Playwright). Deliberately not the Firebase defaults, so e2e runs never
// collide with `npm run dev` + emulators on 9099/8080/5000/4000/4400/4500/9150 (or with a stray
// emulator someone left running). One source of truth: firebase.emulator.json, the app's emulator
// build (VITE_* env), the CSP for e2e, wrangler dev and the e2e helpers all read these.
export const E2E_PORTS = {
  auth: 9199,
  firestore: 8180,
  firestoreWebsocket: 9250,
  hosting: 5100,
  hub: 4410,
  logging: 4510,
  worker: 8797,
  fakeCloudinary: 8790,
  // Phase 5: one stub for every third party the Worker calls (Gemini, oEmbed, recipe sites).
  fakeExternal: 8791,
};

export const e2eOrigin = (port) => `http://127.0.0.1:${port}`;

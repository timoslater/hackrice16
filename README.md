# hackrice16

- `backend/` — Node service running the SmartSpectra SDK on the webcam; broadcasts whether the user's head is facing the screen (yaw/pitch in degrees) over WebSocket (`ws://localhost:8787`).
- `frontend/` — web client (`index.html` is a minimal demo that shows facing / turned away with the live angles).

## Run the backend

```bash
cd backend
cp .env.example .env   # add your key from https://physiology.presagetech.com
npm install
npm run keyring        # Linux without GNOME/KDE only: starts a Secret Service the SDK needs
npm start              # or: nix shell nixpkgs#nodejs_22 -c npm start
```

Then open `frontend/index.html` in a browser.

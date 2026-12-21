# SKYSHIELD — C++ DSA Defence Simulation

A browser-based educational arcade game. The frontend is HTML/CSS/JavaScript, while the simulation state and all core DSA operations are implemented in C++. Node.js is only a lightweight HTTP bridge between the browser and the persistent C++ process.

## Important scope
This is a fictional game simulation. It does not model real missiles, radar systems, weapon guidance, targeting, physical trajectories, or real-world interception. The moving tokens use a preset game countdown and simple visual interpolation.

## Requirements
- Windows: Node.js and a C++17 compiler (`g++`, such as MinGW-w64/MSYS2).
- Linux/macOS: Node.js and `g++` with C++17 support.
- No npm packages are required.

## Windows setup
1. Extract the project folder.
2. Install Node.js if it is not installed.
3. Install a C++17 compiler and ensure `g++` is available in PATH.
4. Double-click `compile.bat`.
5. Double-click `run.bat`.
6. Open `http://localhost:3000` in your browser.

## Linux/macOS setup
```bash
chmod +x compile.sh
./compile.sh
node server.js
```
Open `http://localhost:3000`.

## How to play
- Press **Start simulation**.
- Click anywhere on the map to choose a free destination, then press **Send simulated token**.
- The C++ game engine checks whether the chosen point is inside one of the five fictional protected-zone circles.
- If a protected zone is threatened, its energy shield activates automatically (25 charge; temporary duration). If the point is outside every protected zone, no shield activates and the token passes harmlessly off-grid.
- The defender console also retains optional manual shield activation for a selected city.
- A token reaching a protected city without an active shield lowers its condition by 25%.
- A shield absorbs a token and awards points.
- Charge regenerates slowly. Clearing a wave advances the level and repairs surviving zones.
- Restart at any time. Keyboard: Space fire, 1-5 zone, S shield, P pause, R restart, M sound.

## Interface effects (frontend only)
- **Impacts** – an unshielded hit triggers a fireball, sparks, debris, smoke, shockwave rings, screen shake and a red flash; the city flashes, cracks and smokes as its condition falls.
- **Shields** – a hex-pattern dome deploys with a burst, shows a countdown ring, blinks when about to expire and ripples with a cyan burst when it absorbs a token.
- **Destroyed zones** – a chain of explosions, a "ZONE LOST" banner and screen quake, then a permanent smoking ruin on the map. The side-panel card turns into a hazard-striped OFFLINE card, its map links break and its selector button is crossed out.
- **Interactive map** – hover shows the protected-zone footprint and a live tooltip, clicks ripple, clicking a city selects it, double-click fires, tokens fly on curved paths with trails, a locking reticle and ETA, and the radar sweep pings them.
- **Polish** – animated score count-up, floating `+points` / `-damage` text, level-up banner, low-charge and danger-state pulses, animated game-over screen, cursor spotlight on panels, button ripples, synthesised sound effects (toggle with **M** or the speaker button; no audio files) and `prefers-reduced-motion` support.

The C++ engine and the HTTP protocol are unchanged. Effects are derived by comparing consecutive snapshots.

## Architecture
```text
Browser (HTML/CSS/JavaScript)
        |
        | HTTP + JSON
        v
Node.js server.js (static files + command bridge)
        |
        | line-based commands / JSON snapshots
        v
C++17 backend/main.cpp
        |
        +-- Custom FIFO Queue
        +-- Custom Binary Max Heap
        +-- Graph adjacency list + BFS
        +-- Custom Hash Table (separate chaining)
        +-- Custom Stack
        +-- Merge Sort
        +-- Simulation/game state
```

## DSA complexity
| Structure / algorithm | Operation | Complexity |
|---|---|---|
| Queue | Enqueue / dequeue | O(1) amortized |
| Binary Max Heap | Insert / remove max | O(log n) |
| Binary Max Heap | Peek max | O(1) |
| Graph + BFS | Find connected available zone | O(V + E) |
| Hash table | Average lookup / insert | O(1), worst O(n) |
| Stack | Push / pop | O(1) amortized |
| Merge Sort | Rank alert snapshot | O(n log n) |

## Files
- `backend/main.cpp` — C++ simulation and custom DSA implementations
- `frontend/index.html` — interface
- `frontend/style.css` — visual styling
- `frontend/game.js` — rendering and HTTP calls only
- `server.js` — Node.js HTTP bridge
- `compile.bat` / `compile.sh` — C++ build scripts
- `run.bat` — Windows launch script

## Build a single Windows EXE

1. On the Windows development PC, install Node.js LTS and MinGW-w64 (g++).
2. Double-click `package.bat`.
3. When it finishes, find `dist\\SKYSHIELD.exe`.
4. Double-click that EXE. It starts the local game server and opens the browser.
5. The finished EXE can be copied to another Windows PC; that PC does not need Node.js or g++.

The build step downloads the packaging tool, so internet access is needed once while creating the EXE.
The packaged application still uses the default browser for its graphical interface.

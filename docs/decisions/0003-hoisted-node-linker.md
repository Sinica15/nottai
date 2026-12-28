# ADR 0003: pnpm `node-linker=hoisted`
Expo/Metro in a pnpm monorepo and duplicate-React problems (hit during Phase 0: "Invalid hook call") made hoisting the pragmatic choice. React is pinned to 19.3.0 in desktop and mobile. Revisit when Expo's isolated-linker support is proven for this repo.

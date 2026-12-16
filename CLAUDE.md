# Color Page

Touch grading surface for DaVinci Resolve's Color page on a Galaxy Tab A9+, with a Node companion on
the Windows PC. **Start with [HANDOFF.md](HANDOFF.md)**: current state, how to run, release steps,
standing rules and open issues. Then `README.md` and `docs/`.

Rules that always apply:
- Never modify the CodeDeck project (`../VS Code Tablet Companion`).
- Nothing fake: no simulated Resolve control presented as real, no invented Resolve API capability.
  Check behaviour against Resolve 21 (free) before claiming it.
- No unnecessary dependencies. Decide small things yourself; don't ask about each one.
- Build only; install on the tablet, commit and push only when the user asks.
- Show the PC preview inside the tablet frame (`/preview/`).
- After a change: `npm run typecheck`, `npm test`, `npm run build`. Keep HANDOFF.md current when the
  state changes (release, new behaviour, open issue).

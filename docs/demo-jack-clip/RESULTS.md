# Recorded-clip verification: Jack's 59 s face-on clip (Dec 20, 2026)

Input: iPhone .mov, 58.7 s, 2160x3840 portrait, 30 fps. Converted with ffmpeg to
jack-clip-720.mp4 (720x1280, H.264, no audio) for the SDK. The clip and the
converted files are NOT committed (privacy; *.mov / *.mp4 are gitignored).

Pipeline: Electron replay mode -> src/sdk-file-worker.js in system Node ->
real Presage SmartSpectra SDK 3.5.0 useFile() at realtime pace -> UI state machine.

## Result (real SDK output, nothing mocked)
| Clip time | Event | Evidence |
| --- | --- | --- |
| 0:23.37 | Smile 1 -> bump A-101 | HAPPY confidence 99.96, held 900 ms |
| 0:37.07 | Smile 2 -> bump A-102 | HAPPY confidence 99.96, held 900 ms |
| 0:47.40-0:50.67 | SDK talking detected (72 samples) | speech in audio ~0:46-0:50 |
| 0:48.33 | Slow-breath gesture ignored (talking) | talking guard |

Final tickets: A-101 and A-102 bumped, selected A-103 (5 open, 2 bumped).
Samples delivered to the UI: breathing 1752, expression 1749, talking 1668, breathing rate 11. No SDK errors.

Note: tools/sdk-smoke.js reads the file as fast as possible (no interframe delay).
On this clip that dropped most face-expression samples (expression only from 42.6 s,
39 samples) and produced no bumps. Use realtime pace (sdk-file-worker.js --pace realtime,
the Electron replay default) for recorded-clip checks.

## Screenshots (composited: clip on the left, Electron UI on the right)
- 01_consent_before_replay.png - consent gate before replay starts
- 02_replay_running_neutral_12s.png - replay running, neutral face
- 03_smile1_bump_A101_25s.png - first smile, "Bumped A-101 (smile)"
- 04_smile2_bump_A102_39s.png - second smile, "Bumped A-102 (smile)"
- 05_talking_guard_50s.png - speaking, "Gesture ignored (talking)"
- 06_replay_finished.png - end of clip

These screenshots show Jack's face, so get his OK before publishing them.

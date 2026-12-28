# AR Pencil: Device Validation

## Status: no physical ARCore device was available

Everything below the line "Verified" was run. Everything under "Not verified on hardware" was **not** run on a real phone, because no ARCore Android device was available to the engineer. The code for those paths is written and type-checked, and the maths is unit tested, but the behaviour on real hardware is unknown until someone runs the protocol below.

### Verified (automated, Chrome desktop and phone-sized viewport)

| Item | How |
|---|---|
| Capability detection chooses AR only when `immersive-ar` is confirmed on HTTPS, and explains iOS and non-WebXR browsers | 5 unit tests |
| Floor-plan fallback is fully usable and labelled "not augmented reality" | Browser end-to-end test: draw, undo/redo, destination, autosave, submit, validate, publish, route |
| Save and resume: reloading the page restores the saved draft from the service; unsaved work is mirrored to the phone's storage | Browser end-to-end test |
| Session expiry, revocation, wrong token, submitted-link closure | Service tests and browser test |
| AR to floor and floor to AR coordinate maths, including different phone stances at the same QR marker | 8 unit tests (`frontend/tests/spatial.test.ts`) |
| QR anchor registration, resolution, revocation and "re-establish the reference" message | Service tests |
| Camera permission denial path (manual QR entry, photos from library) | Code path only; no automated denial test |

### Not verified on hardware

| Item | What the code does | What could go wrong |
|---|---|---|
| Camera permission in a real browser | Requested only after a tap (photo, QR scan, AR start) | Browser-specific prompts and site settings |
| `immersive-ar` session start with `hit-test` and `dom-overlay` | `webxrSession.ts` requests them as required and optional features | Devices without ARCore, or browsers that ignore `dom-overlay`, will refuse; the page then says so and keeps floor-plan mode |
| Floor detection | Uses the hit-test ring; no point can be placed until a floor hit exists | Poor lighting, textureless floors, reflective floors |
| Point placement accuracy | Points sit where the hit-test ray meets the detected floor plane | Tracking drift grows with distance walked; no figure is claimed |
| Pathway alignment to the building | Floor coordinates come from the QR marker's stored pose plus the phone's yaw when the marker is scanned | Standing off the marker or facing the wrong way rotates and shifts the whole path. Only the marker's heading assumption ("face the marker's heading when you scan") links AR space to the floor |
| Redrawing a saved path after reopening | `floorToAr` converts every saved point to the new session's space once a marker is scanned | Same alignment error as above, applied to the whole path |
| QR scanning | `BarcodeDetector` where present, else typed code | Chrome Android supports it; iOS Safari does not, so the typed-code path is the one used there |

## What is simulated

Nothing is simulated in the shipped app. The browser tests run the floor-plan mode, which is real but is not AR. There is no mock WebXR layer and no fake anchors. The app never labels a camera-session or floor-plan point as a persistent physical anchor. Only QR anchors are marked persistent.

## Accuracy statement

No centimetre-level (or any numeric) positioning accuracy is claimed or measured. A phone's AR tracking drifts, and the QR-based alignment depends on how the marker is scanned. The device check page records one measured distance error per run so teams can see what their own devices do.

## Protocol for a real device

Use an ARCore Android phone with Chrome, on the deployed HTTPS URL.

1. Open `/spatial-map/diagnostics`. Step 1 should show HTTPS and "immersive-ar supported".
2. **Test camera**. Expect a granted permission and a resolution. Then deny it in site settings and retry, and confirm the message is clear.
3. **Start AR test**. Expect the session to start in under a few seconds. Move the phone slowly over the floor.
4. Confirm the status shows floor detection. Tap to place points. Record how many frames passed before the first floor hit.
5. Accuracy sample: lay a tape measure and mark 1.00 m on the floor. Tap both marks, enter 1.00, press "Measure last two points". Repeat at 3 m and 5 m. Record the cm error each time. Walk a loop of about 20 m and return to the first mark, place a point on it, and record the drift.
6. **Scan a QR code** (any QR) to check scanning.
7. **Write recovery marker**, close the tab, reopen the page, and confirm step 8 reports the marker.
8. Copy the report from the page and attach it to this file.

Then test the real flow:

1. In Studio, create a QR anchor at a known floor position (Mapping sessions then Anchors, or "Create QR marker" in the app) and print it. Fix it to a wall at a measured spot.
2. Generate an AR Pencil link, open it on the phone, tap "START MAPPING (AR)", and scan the marker standing at it and facing the marker's heading.
3. Draw a corridor of 10 m with a turn. Save. Close the app fully.
4. Reopen the same link (within its lifetime), start AR, scan the same marker again. The saved path should reappear on the floor. Note any offset or rotation in cm and degrees.
5. Submit, validate, publish in Studio, and run the route simulation. Compare the Studio distance with the tape measure.

Record results in the table below.

| Date | Device and OS | Chrome version | Step | Result | Measured error |
|---|---|---|---|---|---|
| _not yet run_ | | | | | |

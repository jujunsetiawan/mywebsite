# Story 4.9 — Fullscreen and fit-to-screen

Record the device, OS, browser version, build, and pass/fail for each check. Mark browser actions that the device does not expose as N/A.

## iPhone Safari

- [ ] Tap Start with default sound, then reload and repeat with sound explicitly off. On devices without document fullscreen, both visits start the film in place without a prompt.
- [ ] Verify the fullscreen button is absent in the toolbar and in the compact Menu sheet. Show and hide Safari's bars and rotate the phone; the stage fits between the letterbox bars and the same part of the film remains visible.
- [ ] Swipe to scrub in both directions after resizing. If the browser version supports document fullscreen, also run the entry, refusal and exit checks below; use the system gesture or Esc on an attached keyboard where supported.

## Android Chrome

- [ ] Start with default sound, then reload and Start muted. Verify fullscreen shows the whole document including film controls and that native swipe scrolling advances and reverses the film.
- [ ] In a setup where `document.fullscreenEnabled` is true, deny the fullscreen request if the browser offers that option. Check that Start dismisses Entry and scrubbing works in the window without an app message or automatic retry. If denial cannot be induced, mark this check N/A; the rejected-request path is covered in Playwright.
- [ ] At a settled mid-film position, exit using the browser or system gesture (or Esc on an attached keyboard). Check that the film remains at the same position, does not re-enter on rotation, and can still be scrubbed. Verify that the toolbar button can enter and exit and indicates the current state.
- [ ] In a context that reports document fullscreen as unsupported, verify the iPhone-style fit-to-screen and absent-control checks above.

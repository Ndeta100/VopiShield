# Verification plan

Use synthetic windows with moving frame IDs and a unique fake secret on a second desktop window. Save an independent receiver recording and inspect each frame around transitions. Repeat with a fake secret inside a masked area. Record exact timestamps for the trigger, cover acknowledgment and first covered frame.

| Scenario                                                 | Required observation                                   |
| -------------------------------------------------------- | ------------------------------------------------------ |
| Start, reconnect or restore saved settings               | Local cover until fresh approval                       |
| Switch apps with a private window behind the game        | No desktop pixels appear                               |
| Close game and reopen another window with the same title | Cover remains until new approval                       |
| Trigger shortcut with dashboard minimized                | Cover appears and pending frames are discarded         |
| Resize a masked window or change display scaling         | Cover until mask placement is reviewed                 |
| Stall the interface or frames briefly                    | Covers at the deadline, then continues unassisted      |
| Press the shield during a stall                          | Stays covered until the user resumes                   |
| Kill engine or reset GPU                                 | Receiver covers on fault or deadline and stays covered |
| Add, move or remove a mask while recording               | No interruption, and no frame with an older mask after |
| Deliver a delayed approval or stale frame                | No old video reappears                                 |
| Change scene, save replay or record vertical output      | Protected regions remain hidden in every new frame     |
| Stop or crash one of several outputs                     | The others continue, and a cover still reaches them    |
| Start the camera while covered, or kill its process      | Only the cover appears, then the camera disappears     |
| Speak during video cover                                 | Audio behavior matches the displayed scope             |

Run at 1080p30 and 1080p60 on available AMD, Intel and NVIDIA hardware. Report untested combinations. Include an extended session, repeated interruption cycles and a clean install.

## Single parts

`npm run smoke` runs the main checks. Name parts to run them alone, for example `VOPI_ONLY=detail,masks`. The parts `firefox`, `chrome` and `edge` run when the browser is installed. They open the real browser with an empty profile, make everything but the page red, change toolbars, tabs and side panels during a recording, and count red pixels in every saved frame. `frosted` and `styles` check the look of covers, and `hang` freezes the dashboard during a recording. `assistant` signs in to a local stand-in for OpenAI, checks that tool calls work and that lowering protection is refused, and starts the extension for other AI apps.

## Result template

Record build, host version, OS, GPU, driver, source mode, resolution, scenario, expected result, observed result, frame IDs, latency, failures and follow-up. Keep only synthetic evidence. A passing model test alone cannot demonstrate safe video output.

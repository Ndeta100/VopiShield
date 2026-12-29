# Release checklist

- [x] License VopiShield under GPL-3.0-or-later.
- [ ] Settle product naming.
- [ ] Publish the FFmpeg source offer with each release. The bundled `ffmpeg-static` binary is GPL-3.0-or-later. H.264 can also need a patent license in some countries.
- [x] Add an application icon.
- [ ] Add a publisher name, which comes with the signing certificate.
- [ ] Document supported Windows, GPU and studio versions and excluded configurations.
- [ ] Pass the [verification matrix](testing.md) on every advertised combination.
- [ ] Record measured cover latency, resource costs and remaining exposure limits.
- [ ] Review local permissions, diagnostic redaction, privacy disclosures and reporting channel.
- [ ] Verify keyboard access, shortcuts, tray exit and recovery after interruption.
- [ ] Sign release binaries, generate checksums and test install and uninstall on a clean machine.
- [ ] Install, update and remove the camera component. Uninstall while a video app has the camera open.
- [ ] Verify upgrade and rollback start covered. Check that removed plugins leave no unsafe fallback.
- [ ] Prepare release notes, a short rehearsal guide and a known limitations section.

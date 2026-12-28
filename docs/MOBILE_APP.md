# The phone app

Today MyConfía on a phone is the website, installed (Android: "Install app"; iPhone: Share → Add to Home Screen). `Confia.apk` is that
same website in a store wrapper. There is no Android or iPhone project in this repository yet.

## What the installed app already does

| | Android | iPhone |
|---|---|---|
| Opens and works with no internet | yes | yes |
| Reminders as notifications, sent by our server | yes | yes, once installed (iOS 16.4+) |
| Reminders and a morning summary by email | yes | yes |
| Long-press the icon: Speak, To-dos, Record a meeting, Spaces | yes | no |
| Share something to MyConfía from another app | yes | no |

These have been checked in a desktop browser at phone size, **not on a real phone**. Do that first: section "On a real phone" below.

## What only a native app can do

| Wanted | What it takes |
|---|---|
| A home-screen widget, a lock-screen "record" button | Native code for each system (Kotlin, Swift) |
| Reminders that ring with no internet | The phone's own alarms, set from the to-dos that are on it; refreshed in the background |
| Recording with the screen off | A visible background service (Android), background audio (iPhone) |
| Share to MyConfía on iPhone | A share extension |

An always-listening mode is left out on purpose (ROADMAP 7.12).

This needs a computer with Android Studio, and for iPhone also Xcode and a paid Apple developer account. None of these was on the
computer this version was built on, so nothing native was written: code nobody could compile or try would only look finished.

## The way to do it, when those are there

1. Wrap `frontend/` with Capacitor in a folder of its own (`mobile/`), loading the built files, so there stays one app. `lib/phoneApp.ts`
   already notices it is inside one and hides everything about paying.
2. Google sign-in does not work inside an app's web view. Open it in the phone's browser and come back through an app link; add that
   address in Supabase (Authentication → URL Configuration).
3. Alarms: take the next reminders from the kept copy (`lib/offline.ts`), with the moments from `lib/dueReminder.ts`. iPhone holds 64 at
   most, so set the nearest 60 and refresh them when the app opens and in the background. Switch the server's notification off for a
   phone that sets its own, or each one rings twice.
4. Then the widget (it reads a small file the app writes: next three to-dos), the share extension, and recording in the background.
5. Spaces "Only on this phone" live in the web view's storage. Before the first store version, move them to the app's own storage: a
   website and an app on the same phone don't share them, so ask people to make a backup and put it back in the app.

## On a real phone

- [ ] Install from the browser. Close it fully, flight mode on, open it.
- [ ] A reminder two minutes ahead with the app closed, and one after the phone has lain still for an hour.
- [ ] Long-press the icon: all four open the right screen.
- [ ] Share a link, a photo and a PDF from another app.
- [ ] Record a five-minute meeting with the screen on.
- [ ] TEST_PACK.md, sections "Offline", "Only on this phone" and "Reminders by email".

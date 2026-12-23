# Warranty keeper

Keep bills, track warranties and draft claims. Everything stays on the device, encrypted with a passcode.

## Run it on your laptop

You need Node 22 or newer.

```bash
npm ci
npm run build
npm run preview
```

Open the `localhost` address it prints. While you change code, use `npm run dev` instead.

## Open it on your phone

It is hosted on Vercel at https://warranty-keeper-iota.vercel.app

1. Open that address in Chrome on the phone.
2. Choose **Install** or **Add to Home screen**. It then works offline too, once it has fetched the photo reader (about 11 MB, right after you first unlock it).

On an iPhone, add it to the home screen *before* saving bills. Safari deletes what a page saved after 7 days without a visit, and the home screen app has its own storage.

Anyone with the address can open an empty app. Your bills stay on your phone.

Browsers allow encryption only on https (or `localhost`), so a plain `http` Wi-Fi address shows a notice and won't save bills. To host it again or elsewhere, deploy this folder. `vercel.json` holds the build command and the security headers, and another host needs the same headers.

No server or keys are needed. Each address has its own storage, so use **Security and backup** to move items between them.

## Security

| Risk | What the app does |
|---|---|
| Someone opens the app on your phone | Passcode at every start. It locks after 5 minutes idle or 1 minute in the background |
| Someone copies the app's storage | Items, bill pictures and your name are sealed with AES-256-GCM. The passcode is never stored |
| Someone guesses the passcode | At least 10 characters, 600,000 PBKDF2 rounds a guess, and growing waits after 5 wrong tries in the app |
| Someone changes or swaps stored data | It no longer opens, because every record is checked and tied to its place |
| Someone finds a backup file | It is encrypted too, and making one asks for the passcode |
| A hostile bill, PDF or backup file | Only pictures and PDFs are accepted, sizes are limited, and nothing from a file runs as code |
| Injected or third-party scripts | No outside scripts at all. The headers in `vercel.json` block other scripts, addresses and framing |

What it can't stop: someone holding your unlocked phone with the app open, malware or a rooted phone, a weak passcode you reuse elsewhere, and whoever you send a claim or a saved picture to. The number and size of saved bills can also be seen in storage, but not what they are. Losing both the passcode and the recovery code means the bills are gone.

The first version saved bills unencrypted. When you set a passcode, those are encrypted and the readable copies are deleted.

Found a security problem? Open an issue that says only that you found one, with no details, and wait for a reply.

## Keeping bills safe from loss

| Trouble | What the app does |
|---|---|
| The phone is lost | Reminds about a backup once 3 items, or any item for 3 days, aren't in one |
| The browser won't open its storage | Says so and offers to try again. It never starts empty as if the bills were gone |
| One saved item is damaged | Shows the rest, says how many don't open, and a backup brings them back |
| An older backup is restored | The copy that changed last wins, so newer edits stay |
| A backup file is cut short or partly damaged | Restores everything that is still in it and says what is missing. Every backup is read back before it is handed over |
| The phone closes the app behind the camera | The half-filled bill, picture included, is kept encrypted and offered again |
| The app is open in two windows | They can't overwrite each other's passcode, and each shows what the other changed |
| The recovery code was never written down | A new one is shown at the next unlock, and one can be made any time with the passcode |
| The phone is out of space | Unlocking still works, and saving says what to do |

## Checks

```bash
npm test          # logic, security, safekeeping and the whole app in a simulated browser
npm run build
npm run e2e       # the built app in real Chromium and WebKit (npx playwright install once)
```

GitHub runs all of these on every push (`.github/workflows/check.yml`) and also checks the shipped packages for known security problems. The browser runs cover photo and PDF reading, backup and restore, offline use, updating to a new version, and accessibility in light and dark. Each run keeps pictures of every screen for 7 days.

The bills in `test/bills` are invented. `scripts/make_test_bills.py` makes them again. A run in a browser engine is not a phone, so check the camera, sharing, installing and mail apps on a real one before a release (see below).

## Releasing

1. Raise `version` in `package.json`, and push. Wait for the checks to pass.
2. Deploy that commit to Vercel, first as a preview, then to production.
3. On a phone: open the app, press **Update**, unlock, and see that the old bills are there. Then take a photo of a bill, save it, send a claim to yourself with the bill attached, and send a backup to yourself.

To undo a release, choose **Instant Rollback** on the project's page in Vercel. Version 1.0 reads and writes the same storage as 0.1, so going back keeps every bill. Only backups made by 1.0 need 1.0 to open.

Never change `LABEL`s, record ids or `SAFE_TYPES` in a way that stops old data from opening. Raising `ROUNDS` is safe, because each seal carries its own number.

## Where things are

```
src/lib/readBill.ts    bill text to form values (start here when a bill reads wrong)
src/lib/scan.ts        opens photos and PDFs, runs the reading engine
src/lib/warranty.ts    end dates, time left, sort order
src/lib/claim.ts       the messages and the claim checklist
src/lib/calendar.ts    the reminder file
src/lib/crypto.ts      all the encryption, and the passcode rules
src/lib/store.ts       the vault: sealed storage, unlocking, wrong-try limits
src/lib/backup.ts      encrypted save and restore
src/lib/nudge.ts       when to remind about a backup
src/lib/phone.ts       install help for Android and iPhone
src/lib/offline.ts     the page's side of offline use and updates
src/sw.js              the service worker (vite.config.ts fills in its file lists)
src/ui/Gate.tsx        lock screens and auto-lock
src/ui/                one file per screen
vercel.json            security headers for hosting (preview uses them too)
test/e2e/              the checks that run in real browsers
```

## Good to know

- The last covered day is the day before the anniversary: one year from 10 Jan 2026 covers up to 9 Jan 2027. Brands differ by a day, and this is the safer one.
- 05/03/2026 is read as 5 March.
- When a bill writes its total in words, the app uses that, because the ₹ sign is often misread as a digit.

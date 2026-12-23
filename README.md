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
2. Choose **Add to Home screen**. It then works offline too.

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
| Someone finds a backup file | It is encrypted too, and saving one asks for the passcode |
| A hostile bill, PDF or backup file | Only pictures and PDFs are accepted, sizes are limited, and nothing from a file runs as code |
| Injected or third-party scripts | No outside scripts at all. The headers in `vercel.json` block other scripts, addresses and framing |

What it can't stop: someone holding your unlocked phone with the app open, malware or a rooted phone, a weak passcode you reuse elsewhere, and whoever you send a claim or a saved picture to. The number and size of saved bills can also be seen in storage, but not what they are. Losing both the passcode and the recovery code means the bills are gone.

The first version saved bills unencrypted. When you set a passcode, those are encrypted and the readable copies are deleted.

## Tests

```bash
npm test
```

They read invented bills in `test/bills` (two photos, a photo with no bill, and a PDF) with the same engine as the app, and walk through adding, editing, claiming, locking, backing up and deleting. `test/security.test.ts` tries to read the raw storage, tamper with it, guess the passcode and restore hostile backups. They run in a simulated browser, so check the camera, sharing and installing on a real phone. On the hosted address, only the first screen has been opened in a real browser. `scripts/make_test_bills.py` makes the bills again.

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
src/ui/Gate.tsx        lock screens and auto-lock
src/ui/                one file per screen
vercel.json            security headers for hosting (preview uses them too)
public/sw.js           offline copy (raise the number in CACHE when public/ocr changes)
```

## Good to know

- The last covered day is the day before the anniversary: one year from 10 Jan 2026 covers up to 9 Jan 2027. Brands differ by a day, and this is the safer one.
- 05/03/2026 is read as 5 March.
- When a bill writes its total in words, the app uses that, because the ₹ sign is often misread as a digit.

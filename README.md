# RajeshID | IDCards · Phase 1

Try one complete school ID workflow on a Windows PC. **Use fictional records and sample portraits only.** Everything runs on this computer. There is no public registration link and no connection to Drive, Firebase, email or a billing account.

## Start the demonstration

1. Open `RajeshID_Local` in File Explorer. If you downloaded the ZIP, choose **Extract All** first. Keep the launcher beside the other app files.
2. Double-click **Launch_RajeshID.cmd**. Keep the first command window open. If the server is already running, it keeps the current staff PINs. If the browser stays closed, open [RajeshID on this PC](http://127.0.0.1:4836/) in Chrome or Edge.
3. Open **Local_staff_codes.txt** in the running app folder. It contains the current owner and school PINs. A fresh server start changes the PINs and keeps saved practice records. A second launch will reuse the running copy.

The launcher checks for the bundled Windows Node runtime, then for Node on the command path. On another PC use [Node.js](https://nodejs.org/) 24.12 or newer. There is no package installation step. If running manually in a terminal, use `node api/server.ts` in this directory. To end a server you started from a console, press Ctrl+C in that console. Closing a browser tab alone leaves the server running.

## If the window does not open

| What you see | What to do |
| --- | --- |
| **Already running** or **RajeshID is ready** | Open the address printed in the command window. The normal address is `http://127.0.0.1:4836/`. |
| **Could not confirm that the browser opened** | Leave the first server window open. Paste its address into your browser. If the regular Chrome or Edge profile is unavailable, the launcher may use a separate temporary browser profile. Sign in again in that profile using the same current PIN. |
| **Could not find its application files** | Extract the whole ZIP to a writable folder. Open the command file inside the extracted folder. |
| **Needs Node.js** | Install Node.js 24.12 or newer and double-click the launcher again. |
| **Another program is using port 4836** | In the app folder, open PowerShell and run `$env:RAJESHID_PORT='4837'`, then `.\Launch_RajeshID.cmd`. Use the new address shown in the window. Use one running copy per data folder. |

To test the default server directly, open the [local status page](http://127.0.0.1:4836/api/health). If it shows `RajeshID` and `local`, the server is ready. Do not remove `.local` or the staff PIN file when troubleshooting.

## Try one student in five minutes

| Step | What to do | Expected result |
| --- | --- | --- |
| 1. Registration | Select **Fill sample data**. Keep Mallige Public School. Follow **Continue** through Family and Photo. Try **Edit or replace**, adjust the zoom and **Apply crop**. Confirm the sample details and submit. | The student is Pending. Note the admission ID. |
| 2. School access | Open **Principal** and try Nandi Valley School with its own PIN. Sign out, then choose Mallige Public School and its PIN. | Only Mallige can see the new student. |
| 3. Approval | Select **Review**. Change the roll number to `005` and select **Save & approve**. | The student is Approved. |
| 4. Production | Sign out. Open **School office** with the Owner PIN. Select **Excel + photos** and extract the download. | The workbook contains the Kannada name and `005`. Each photo path points to a matching 600 × 800 JPEG. |
| 5. Correction | Sign back in as Mallige, choose **Remove approval**, then check **School office** again. | The student disappears from new downloads. Files already saved on the PC do not change. |
| 6. Recovery | As principal, delete the sample. As owner, open **Deleted students** and choose **Restore to pending**. | The principal can review it again. A fresh approval is required. |

Use a separate private browser window to keep two staff roles open at the same time. Tabs in one browser profile share one login. For a duplicate check, repeat the same name, date of birth and admission number. The second submission is refused. The owner can create and deactivate practice schools in **Manage schools**. Deactivation invalidates the principal’s session.

## What the local build stores

- The SQLite file under `.local` holds the submitted details, cropped JPEGs, school settings and activity history. It persists across restarts. No original photo is saved by the application.
- PINs are a convenience for a single trusted PC. Anyone able to read the app folder can access these files. Avoid entering any student data or sharing the working folder. Share the clean ZIP instead.
- For Excel alone, choose **Excel**. Photo paths use the same order and names as the ZIP. Duplicate filenames get a numbered suffix. The school selector controls export scope. Search and class filters only change the visible table.
- The ZIP limit is 50 MB of JPEG data per download in this build. Use small demonstration batches. The full 2,001–5,000 photo workflow, private Google Drive access, SMS-free staff authentication, real mobile tests and print proofs belong to later phases.
- The server listens only on this computer. A phone cannot open the PC’s loopback address. To examine the narrow layout on this PC, press F12 in Chrome or Edge and use Ctrl+Shift+M.

## Reproduce the local checks

Run `node --test tests/workflow.test.mjs`. Each run uses a temporary database on a separate loopback port. The checks cover invalid submissions, overlapping duplicate registrations, school access, photo protection, approval changes, recovery, school deactivation, Unicode exports and filename collisions. One batch uses 30 sample students split across two schools, with 15 approvals.

The browser uses native modules in `web`. The Node server in `api` uses SQLite. Form validation lives in `shared`. The bundled components are [jpeg-js](https://github.com/jpeg-js/jpeg-js) 0.4.4, [JSZip](https://stuk.github.io/jszip/) 3.10.1 with pako and icons from [Lucide](https://lucide.dev/). Their licenses are included under `vendor`.

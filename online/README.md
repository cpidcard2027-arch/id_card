# RajeshID online test

This is a temporary, shared, cross-device test. Use fictional names and sample
photos only. The test stores photos and records in the Firebase project's
`preview*` Firestore collections. It does not use Google Drive. The original
local application remains separate.

The owner signs up with the project owner's email, verifies it, and signs in to
School office. Add a fictional school and the email of its test principal. The
principal creates and verifies an account with that address, then opens the
school's principal link. The same verified owner email may be assigned to a
test school when trying both roles.

In **Manage schools**, copy each school's registration link and principal
link. Its registration form opens with that school fixed; submissions appear
for its assigned principal to review. Principals can also copy their school's
registration link from their dashboard. The links are shareable and do not
authenticate people who submit registrations.

New registrations require class or degree, gender, father's name, contact
mobile and residential address. Earlier records remain available to review.
These required-field checks run in the browser and are not enforced against
direct Firestore requests.

These are prototype safeguards, not production approval. The browser performs
duplicate checks and validates photos, while the Firestore rules limit access,
field lengths and state changes. A determined client can bypass the duplicate
algorithm and full JPEG decoding is not performed in Firestore rules. The test
has no server-side bot protection, Drive photo storage, production audit trail,
or verified bulk export. Do not collect real student data or share this test
widely. Complete the planned secure backend, Google Drive connection and access
tests before a real pilot.

## Run the security-rule tests

Use a recent Node.js and a compatible Java runtime, then run `npm install` and
`npm run test:rules` from this directory. The test refuses to run unless the
Firestore emulator is on `127.0.0.1:8088`; it uses the fictional project ID
`demo-rajeshid-rules` and never targets the live Firebase database.

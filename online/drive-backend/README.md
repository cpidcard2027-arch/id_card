# Private Drive connection test

This is an **undeployed connection prototype**. It does not yet handle
student photos. The existing online preview continues to store fictional
test photos in Firestore; do not enter real student information.

The owner-only connection checks the selected folder and stores authorization
securely. Its sample test writes a generated, non-personal JPEG to a private
test folder, reads it back and reuses the same file when retried. It does not
modify existing student records. The sample remains until reviewed for
cleanup.

Run the local tests from the project root:

```sh
node --experimental-vm-modules --test tests/drive-connection.test.mjs tests/drive-worker.test.mjs tests/drive-client.test.mjs tests/drive-sample.test.mjs
```

These tests use simulated cloud services. A separate test deployment and
owner authorization are needed to verify the real connection. Student
uploads, access controls, recovery and exports still require implementation
and testing before a real school can use the app. Keep account-specific
configuration and credentials private.

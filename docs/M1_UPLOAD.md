# M1.1 local video upload

HTTP 202 confirms local receipt only. The server checks the declared MIME type
(`video/mp4`) and byte count. It does not verify the container, duration or
contents. There is no cloud upload or processing.

Multer writes to a random file in a fresh directory under the operating system's
temporary folder. The server removes that directory before responding on success
or failure. A forced process exit or a filesystem error can leave an
`andaaz-upload-*` directory behind. Only the receipt stays in memory.
Jobs remain queued with no active stage until the server restarts, when all
receipts disappear. Future processing will require a fresh upload.

## Test with Postman

1. From the repository root, run `cd server`, then `npm ci` on a fresh checkout
   and `npm run dev`. Only the server needs to run.
2. Create a POST request to `http://localhost:3000/api/jobs`.
3. Select **Body → form-data**. Add one key named `video`, switch its type
   from **Text** to **File**, and choose a small, consented MP4. Use
   `video/mp4` for the file part. Let Postman set the request Content-Type
   automatically so it includes the multipart boundary.
4. Send and expect **202** with `{"jobId":"<uuid>","status":"queued"}`.
5. Copy the returned ID into `http://localhost:3000/api/jobs/<uuid>` and send
   a GET request. Expect **200** with the same ID and status, plus
   `"stage": null` and `"error": null`.

| Try | Expected HTTP status |
| --- | --- |
| Missing or empty file, wrong key, extra fields or duplicate files | 400 |
| File larger than 50 MiB (52,428,800 bytes) | 413 |
| File part with a MIME type other than video/mp4 | 415 |
| GET with an unknown ID | 404 |

Run `npm test` in `server` for automated checks using synthetic bytes.

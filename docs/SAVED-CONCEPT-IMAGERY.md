# Review a concept image against its saved native option

Keep illustrative imagery separate from sheets and native 3D geometry. Use
an authorized connection to the exact model or option branch and save a
named version of an actual native 3D view. Pass that named version, the
revision and view ID to `prepareConceptImageReceipt` with a local PNG.
Keep the returned JSON beside the exact image bytes. The view must already
have a saved camera and crop box. A default inferred live view is not enough.

When reopening, pass the PNG and JSON to `reviewConceptImageReceipt` on the
same authorized model. Present `label` below the image **even when the source
revision matches**. Present `detail` alongside it. If the saved model has
advanced, `detail` identifies both revisions. This is intentionally
conservative and does not infer that a revision was only a rename or note.
An unavailable pin, mismatched camera, malformed receipt, or modified image
does not produce a matching review.

The receipt records an association with a saved camera and file, not how the
pixels were generated or what they faithfully represent. It accepts a bounded
PNG header and hashes the entire file. It does not decode or attest the pixels,
fetch URLs, invoke an image provider, save a native model record, share the
image, or publish anything into an issued set. Store both files with the
normal workspace access controls. Reading a receipt does not grant option
access. This is a sync API for an existing authorized host, not a new viewer
or approval flow.

## Keep feedback on the original concept pixel

Use `prepareConceptPixelFeedback` with the checked current image and its
receipt. Coordinates are zero-based integer pixels in the original image,
from its top-left. Keep the returned feedback JSON beside the source pair.
It is caller-owned text. Store it privately unless an existing permission
and sharing workflow explicitly allows sharing it.

`readConceptPixelFeedback` checks the same authorized native history, full
image bytes and exact image receipt again. Its marker is at the pixel centre,
relative to the full original image. Use the actual image content rectangle,
not any surrounding letterbox. Even if a replacement has the same size or
pixels, a different receipt cannot pick up the old marker. A historical
marker appears only when reopening its original, older image.

Use `request_native_review` to flag a concern for someone to revisit. It
never creates a question anchor or edit from an image coordinate. A reviewer
must separately select a current element or drawing region using native
review. The receipt contains no actor assertion, permission, phase change
or issue disposition. It does not publish to a review queue or add an editor
panel.

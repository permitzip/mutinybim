# Check one IDS rule against an issued IFC

The offline verifier compares two local files with the SHA-256 values recorded
by their issuer or reviewer. It never rewrites either file, follows schema
URLs, or uploads anything. A matching hash identifies the exact file. It
doesn't establish the issuer's identity or a MutinyBIM revision on its own.

```sh
node --import tsx scripts/bim/check-ifc-ids.mts issued.ifc door-name.ids \
  --ifc-sha256 "$ISSUED_IFC_SHA256" --ids-sha256 "$REVIEWED_IDS_SHA256"
```

Save stdout to keep the JSON receipt beside the two files. Exit code **0** means
the supported rule passed, **1** means it failed, and **2** means it wasn't
checked. A receipt records the hashes, the verification profile, exact counts,
and up to twenty failing IFC GlobalIds. Neither a missing verifier nor an
unsupported or unreadable file can return a pass. If the command cannot
start, use the absence of a JSON receipt as no result.

## Supported rule

The document must contain one specification for IFC4X3_ADD2, with required
applicability (one or more exact `IFCDOOR` entities) and one required literal
`Name` attribute requirement. A file with no applicable doors fails the
minimum occurrence requirement. A doorway with no name or a different name
fails the name requirement. The match is case-sensitive and checks the string
from the issued IFC's STEP data, not the native editor model. The verifier
rejects the entire IDS rather than silently ignoring extra specifications,
facets, or unsupported restrictions.

An example IDS is included with the [synthetic test fixtures](../scripts/bim/__tests__/ids-fixtures/door-name.ids).
See the [buildingSMART IDS 1.0 schema](https://standards.buildingsmart.org/IDS/1.0/ids.xsd)
and [entity facet definition](https://github.com/buildingSMART/IDS/blob/development/Documentation/UserManual/entity-facet.md).

This is not a full IDS engine or a STEP schema validator. It does not check other
entities, properties, relationships, IDS restrictions, semantic validity of the
file, or compliance with any code. It reads a complete UTF-8 STEP file with one
DATA section up to 16 MiB and a UTF-8 IDS up to 64 KiB. No external verifier is required.

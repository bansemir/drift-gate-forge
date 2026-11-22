// `hashlib.sha256(data).hexdigest()`: the SHA-256 of the bytes, lower-case hexadecimal.
//
// The one file under src/engine that imports a `node:` module (ruling R29): the Forge runtime is Node,
// and a hand-written SHA-256 would be code to get wrong for no gain. Nothing here touches the network
// or the file system.

import { createHash } from "node:crypto";

export function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

"""Extract only structured diagnostic codes and source positions from a private log."""
import json
from pathlib import Path
import re
import sys
text = Path(sys.argv[1]).read_bytes()[-262144:].decode(errors="replace")
codes = re.findall(r"""\bcode:\s*['"]([0-9A-Z_]{3,40})['"]""", text)
frames = re.findall(r"/scripts/([a-z0-9._-]+\.mjs):(\d{1,5}):(\d{1,5})", text)
guards = {
    "Exact existing pgcrypto binding differs": "PGCRYPTO_BINDING",
    "Exact unchanged digest helper differs:": "GLOBAL_HELPER",
    "Digest repair recovery guard is not ALWAYS": "RECOVERY_GUARD",
    "Exact digest caller predecessor differs:": "CALLER_PREIMAGE",
    "Exact digest caller metadata differs:": "CALLER_METADATA",
    "Exact digest caller recovery predecessor differs:": "RECOVERY_PREIMAGE",
    "Digest caller replacement identity differs:": "REPLACEMENT_IDENTITY",
    "Digest caller replacement authority/readback differs:": "REPLACEMENT_AUTHORITY",
    "Digest caller exact recovery update count differs:": "RECOVERY_COUNT",
    "Digest caller recovery/grant readback differs:": "RECOVERY_READBACK",
    "Digest repair changed authority surface": "AUTHORITY_SURFACE",
    "Digest repair changed global helper": "GLOBAL_HELPER_READBACK",
    "Digest repair did not preserve ALWAYS guard": "RECOVERY_GUARD_READBACK",
}
guard_codes = sorted({code for message, code in guards.items()
                      if re.search(r"refused \(P0001\): " + re.escape(message), text)})
Path(sys.argv[2]).write_text(json.dumps({"guard_codes": guard_codes, "codes": codes[-10:], "source_positions": frames[-12:]}))

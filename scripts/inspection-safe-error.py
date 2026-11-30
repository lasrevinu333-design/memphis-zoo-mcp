"""Extract only structured diagnostic codes and source positions from a private log."""
import json
from pathlib import Path
import re
import sys
text = Path(sys.argv[1]).read_bytes()[-262144:].decode(errors="replace")
codes = re.findall(r"""\bcode:\s*['"]([0-9A-Z_]{3,40})['"]""", text)
frames = re.findall(r"/scripts/([a-z0-9._-]+\.mjs):(\d{1,5}):(\d{1,5})", text)
Path(sys.argv[2]).write_text(json.dumps({"codes": codes[-10:], "source_positions": frames[-12:]}))

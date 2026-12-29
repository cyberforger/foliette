"""Static check only. No installer, registry access, shell calls or user profile."""
from pathlib import Path
import json
import re

root = Path(__file__).resolve().parents[1] / "src-tauri"
install = json.loads((root / "installer.json").read_text("utf8"))
portable = json.loads((root / "tauri.conf.json").read_text("utf8"))
assert "installed" in install["build"]["features"]
assert "installed" not in portable["build"].get("features", [])
nsis = install["bundle"]["windows"]["nsis"]
assert nsis["installMode"] == "currentUser"
script = (root / nsis["installerHooks"]).read_text("utf8")
types = {"md", "markdown", "mdx"}
for macro in ["FolietteType", "RemoveFolietteType"]:
    assert set(re.findall(r"!insertmacro " + macro + r" (\w+)", script)) == types
assert '!insertmacro FolietteVerb "Directory"' in script
assert r'SystemFileAssociations\.' in script
assert "UserChoice" not in script
for line in script.splitlines():
    if line.strip().startswith(("WriteReg", "DeleteReg")):
        assert ' HKCU ' in line
        assert any(k in line for k in ("${FOL_VERB}", "${FOL_DOC}"))
        if r"${FOL_CLASSES}\.${EXT}" in line:
            assert r"\OpenWithProgids" in line
commands = [s for s in script.splitlines() if 'WriteRegStr' in s and '\\command"' in s]
assert len(commands) == 2
assert all(r'''"$INSTDIR\foliette.exe" "%1"''' in s for s in commands)
assert r'DeleteRegKey HKCU "${FOL_CLASSES}\Directory\${FOL_VERB}"' in script
print("PASS static NSIS scope, command quoting, three types, directory and per-user cleanup")

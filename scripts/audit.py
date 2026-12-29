"""Check release inputs and derive an inventory from both lockfiles, without publishing."""
import json, os, re, subprocess, sys, tomllib
from pathlib import Path

root=Path(__file__).resolve().parents[1]
os.chdir(root)
def read(file):
    return json.loads(Path(file).read_text(encoding="utf-8-sig"))

app=read("package.json")
version=app["version"]
rust=tomllib.loads(Path("src-tauri/Cargo.toml").read_text())
assert version==rust["package"]["version"]==read("src-tauri/tauri.conf.json")["version"]==read("package-lock.json")["version"]
tag=os.environ.get("GITHUB_REF","")
if tag.startswith("refs/tags/"):
    assert tag=="refs/tags/v"+version, "Version tag must match package versions"

files=subprocess.check_output(["git","ls-files","-co","--exclude-standard","-z"]).decode().split("\0")
secret=re.compile(rb"-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----|gh[pousr]_\w{35,}|github_pat_\w{40,}|AKIA[A-Z0-9]{16}|[A-Za-z]:[\\/]Users[\\/][^\\/ \r\n]+[\\/]",re.I)
for name in filter(None,files):
    path=Path(name)
    if not path.is_file(): continue
    assert not name.lower().endswith((".review.json",".pem",".key",".pfx",".p12",".exe",".dll",".env",".sig",".log")),name
    if path.suffix.lower() not in {".png",".ico"}:
        assert not secret.search(path.read_bytes()),"Check possible private material in "+name

assert "MIT License" in Path("LICENSE").read_text()
mark=Path("third-party/MarkSide-LICENSE").read_text(encoding="utf8")
assert "Jing Yang" in mark
if len(sys.argv)>1:
    meta=read(sys.argv[1])
else:
    meta=json.loads(subprocess.check_output(["cargo","metadata","--locked","--features","installed","--manifest-path","src-tauri/Cargo.toml","--format-version","1","--filter-platform","x86_64-pc-windows-msvc"]))
rows={}
texts={}
def add(source,name,version,license,folder):
    if not license: raise RuntimeError("License missing: "+name)
    key=f"{source} {name} {version}"
    rows[key]=license
    if not folder.is_dir():raise RuntimeError(f"Missing dependency: {key}")
    for f in folder.iterdir():
        if f.is_file() and re.match(r"^(?:licen[sc]e|copying|notice|copyright|ofl)(?:[._-].*)?$",f.name,re.I):
            data=f.read_text(encoding="utf8",errors="replace").strip()
            if data:texts.setdefault(data,set()).add(key)
for rel,p in read("package-lock.json")["packages"].items():
    if not rel or p.get("dev"):continue
    add("npm",p.get("name",rel.split("node_modules/")[-1]),p["version"],p.get("license"),Path(rel))
for p in meta["packages"]:
    if p["name"]!="foliette":
        add("cargo",p["name"],p["version"],p.get("license") or p.get("license_file"),Path(p["manifest_path"]).parent)
for notice in read("third-party/notices.json"):
    for identifier in notice["packages"]:
        if identifier in rows:
            texts.setdefault(notice["text"].strip(),set()).add(identifier)
dest=Path("src-tauri/target/distribution")
dest.mkdir(exist_ok=True,parents=True)
inventory="\n".join(f"{k}\t{rows[k]}" for k in sorted(rows))
(dest/"dependencies.tsv").write_text("Package\tDeclared license\n"+inventory+"\n",encoding="utf8")
covered=set().union(*texts.values())
missing=sorted(rows.keys()-covered)
(dest/"notice-review.txt").write_text("\n".join(missing),encoding="utf8")
sources="Unmodified MPL components and corresponding source archives:\n"+"\n".join(
    f"https://crates.io/api/v1/crates/{p['name']}/{p['version']}/download"
    for p in meta["packages"] if "MPL-2.0" in (p["license"] or ""))
output=[sources,"Foliette "+version,Path("LICENSE").read_text(),"MarkSide · adapted reading and text anchoring code",mark,inventory]
for text,keys in sorted(texts.items(),key=lambda item:sorted(item[1])):
    output.extend([", ".join(sorted(keys)),text])
(dest/"THIRD-PARTY-NOTICES.txt").write_text("\n\n".join(output),encoding="utf8")
print(f"PASS: versions, input scan and {len(rows)} dependencies. {len(missing)} without a notice require review.")
if missing: raise SystemExit("See "+str(dest/"notice-review.txt"))

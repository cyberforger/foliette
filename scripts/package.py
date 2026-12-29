"""Stage only named release assets. No API tokens or publication steps."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib,json,os,shutil,subprocess,sys

root=Path(__file__).resolve().parents[1]
os.chdir(root)
version=json.loads(Path("package.json").read_text())["version"]
dist=Path("src-tauri/target/distribution")
out=dist/"assets"
out.mkdir(parents=True,exist_ok=True)
if any(out.iterdir()):
    raise SystemExit("Use a fresh assets directory. Existing files were not replaced.")
portable,setup=map(Path,sys.argv[1:3])
if (dist/"notice-review.txt").read_text().strip():
    raise SystemExit("Resolve missing third-party notices before packaging")
if not (portable/"foliette.exe").is_file() or not setup.is_file():
    raise SystemExit("Build the two binaries first")
notices=dist/"THIRD-PARTY-NOTICES.txt"
with ZipFile(out/f"Foliette_{version}_x64-portable.zip","x",compression=ZIP_DEFLATED) as z:
    for path in [portable/"foliette.exe",portable/"WebView2Loader.dll",Path("LICENSE"),notices,Path("README.md"),Path("README.zh-CN.md")]:
        if path.name=="WebView2Loader.dll" and not path.exists(): continue
        z.write(path,path.name)
with ZipFile(out/f"Foliette_{version}_x64-portable.zip") as z:
    if z.testzip(): raise RuntimeError("Portable archive CRC error")
exe=out/f"Foliette_{version}_x64-setup.exe"
shutil.copyfile(setup,exe)
for f in [notices,dist/"dependencies.tsv"]:
    shutil.copyfile(f,out/f.name)
if os.environ.get("TAURI_SIGNING_PRIVATE_KEY"):
    if not os.environ.get("FOLIETTE_UPDATE_PUBLIC_KEY"): raise SystemExit("Missing public key")
    cli=root/"node_modules/@tauri-apps/cli/tauri.js"
    subprocess.run(["node",cli,"signer","sign",exe],check=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL)
    signature=Path(str(exe)+".sig").read_text().strip()
    entry={"url":f"https://github.com/cyberforger/foliette/releases/download/v{version}/{exe.name}","signature":signature}
    manifest={"version":version,"notes":os.environ.get("RELEASE_NOTES",f"Foliette {version}"),"platforms":{"windows-x86_64":entry}}
    (out/"latest.json").write_text(json.dumps(manifest,indent=2,ensure_ascii=False),encoding="utf8")
elif os.environ.get("GITHUB_REF","").startswith("refs/tags/"):
    raise SystemExit("Tagged builds require release credentials")
lines=[hashlib.sha256(f.read_bytes()).hexdigest()+"  "+f.name for f in sorted(out.iterdir())]
(out/"SHA256SUMS").write_text("\n".join(lines)+"\n",encoding="ascii")
print("Prepared "+str(out))

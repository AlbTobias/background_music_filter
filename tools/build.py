"""Offline, dependency-free, deterministic extension assembly."""
from pathlib import Path
import hashlib
import json
import shutil

ROOT = Path(__file__).resolve().parents[1]

def build():
    lock = json.loads((ROOT / 'vendor/lock.json').read_text())
    for name, entry in lock.items():
        data = (ROOT / 'vendor' / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != entry['sha256']:
            raise SystemExit(f'Vendor hash mismatch: {name}')
    dest = ROOT / 'dist'
    # Only remove the fixed build output beneath the verified workspace root.
    assert dest.resolve() == ROOT.resolve() / 'dist'
    if dest.is_symlink():
        raise SystemExit('Refusing symlinked dist directory')
    if dest.exists():
        shutil.rmtree(dest)
    shutil.copytree(ROOT / 'src', dest)
    (dest / 'vendor').mkdir()
    for name in lock:
        shutil.copyfile(ROOT / 'vendor' / name, dest / 'vendor' / name)
    shutil.copyfile(ROOT / 'vendor/lock.json', dest / 'vendor/lock.json')
    for name in ['MODEL.md', 'LICENSE']:
        if (ROOT / name).exists():
            shutil.copyfile(ROOT / name, dest / name)
    print(f'Load unpacked: {dest}')

if __name__ == '__main__':
    build()

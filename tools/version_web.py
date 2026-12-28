"""Refresh Studio asset URLs after edits. Run with --check to validate without writing."""
import argparse
from hashlib import sha256
from pathlib import Path
import re

WEB = Path(__file__).resolve().parents[1] / 'local_generation_studio/web'
ASSET = re.compile(r"""(?P<start>from\s+['"]|(?:href|src)=['"])\./(?P<name>[\w-]+\.(?:css|mjs))(?:\?v=[a-z0-9]+)?(?=['"])""")


def verify_assets(check):
    versions, visiting, changed = {}, set(), []

    def visit(name):
        if name in versions:
            return versions[name]
        if name in visiting:
            raise ValueError(f'Circular import in {name}')
        visiting.add(name)
        path = WEB / name
        original = path.read_bytes()
        def replace(link):
            file = link['name']
            return f"{link['start']}./{file}?v={visit(file)}"
        content = ASSET.sub(replace, original.decode('utf-8')).encode('utf-8')
        if content != original:
            changed.append(name)
            if not check:
                path.write_bytes(content)
        visiting.remove(name)
        versions[name] = sha256(content).hexdigest()[:12]
        return versions[name]

    visit('index.html')
    visit('phone-draft.mjs')
    visit('phone-chat.mjs')
    if check and changed:
        raise SystemExit('Run python tools/version_web.py to refresh ' + ', '.join(changed))
    print('Checked', len(versions), 'web files. Updated', len(changed))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    verify_assets(parser.parse_args().check)

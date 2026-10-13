# coding: utf-8
"""Run from app: python3 scripts/import-services.py. Imports ZIP CSVs from ../Addresses."""
import csv, hashlib, io, json, zipfile
from pathlib import Path
from datetime import datetime, timezone
ROOT = Path(__file__).resolve().parents[1]
ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
def valid_tron(address):
    try:
        if len(address) != 34 or not address.startswith('T'): return False
        value = 0
        for char in address: value = value * 58 + ALPHABET.index(char)
        raw = value.to_bytes(25, 'big')
        digest = hashlib.sha256(hashlib.sha256(raw[:21]).digest()).digest()
        return raw[0] == 65 and raw[21:] == digest[:4]
    except (ValueError, OverflowError): return False
indexes = {'tron': {}, 'bitcoin': {}}
sources = []
skipped = 0
for archive in sorted((ROOT.parent / 'Addresses').glob('*.zip')):
    rows = 0
    with zipfile.ZipFile(archive) as bundle:
        for name in sorted(bundle.namelist()):
            if not name.lower().endswith('.csv'): continue
            for row in csv.DictReader(io.StringIO(bundle.read(name).decode('utf-8-sig'))):
                address = row['Address'].strip()
                if not address: continue
                rows += 1
                if valid_tron(address): chain = 'tron'
                elif address.startswith(('bc1', '1', '3')): chain = 'bitcoin'
                else:
                    skipped += 1
                    continue
                label = {'label': row.get('Description', '').strip(), 'tag': row.get('Tags', '').strip(), 'source': archive.name}
                labels = indexes[chain].setdefault(address, [])
                if label not in labels: labels.append(label)
    sources.append({'file': archive.name, 'sha256': hashlib.sha256(archive.read_bytes()).hexdigest(), 'rows': rows})
if not sources or not indexes['tron']: raise SystemExit('No valid TRON data; existing indexes unchanged.')
for chain, addresses in indexes.items():
    output = {'importedAt': datetime.now(timezone.utc).date().isoformat(), 'sources': sources, 'skipped': skipped, 'addresses': addresses}
    (ROOT / 'data' / ('services-' + chain + '.json')).write_text(json.dumps(output, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
print(json.dumps({'tron': len(indexes['tron']), 'bitcoin_reserved': len(indexes['bitcoin']), 'skipped': skipped}))

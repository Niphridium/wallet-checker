"""Isolated database drill. Set PG_BIN to the directory containing initdb and pg_ctl."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from uuid import uuid4
from zipfile import ZipFile

import psycopg
from psycopg.types.json import Jsonb

HERE = Path(__file__).resolve().parent
MIGRATIONS = HERE.parents[1] / "supabase" / "migrations"


def drill(root, env):
    source, target = "case_source", "case_restored"
    owner, case, report, thread = [str(uuid4()) for _ in range(4)]
    def connect(name, **options):
        return psycopg.connect(host=env["PGHOST"], port=env["PGPORT"], user="postgres", dbname=name, **options)

    with connect("postgres", autocommit=True) as db:
        db.execute("create role anon; create role authenticated; create role service_role bypassrls")
        db.execute("create database case_source")
        db.execute("create database case_restored")
    for name in [source, target]:
        with connect(name) as db:
            db.execute("""create schema auth; create table auth.users(id uuid primary key);
                       create function auth.uid() returns uuid language sql stable as $$
                       select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$""")
            for migration in sorted(MIGRATIONS.glob("*.sql")):
                db.execute(migration.read_text())
            if name == source:
                db.execute("insert into auth.users values (%s)", (owner,))

    sha = lambda data: hashlib.sha256(data).hexdigest()
    # The ZIP fixture isolates archive identity and byte preservation from PDF rendering.
    identity = {"caseId": case, "version": 1, "lang": "ru"}
    files = {"dossier.json": json.dumps({**identity, "notes": "first"}).encode(), "dossier.pdf": b"%PDF-drill",
             "dossier.csv": b"case,version", "history.json": b"{}", "metrics.json": b"{}"}
    manifest = json.dumps({**identity, "scope": "saved-case", "files": [{"name": n, "size": len(b), "sha256": sha(b)} for n,b in files.items()]}).encode()
    archive = io.BytesIO()
    with ZipFile(archive,"w") as z:
        for n,b in files.items():
            z.writestr(n,b)
        z.writestr("manifest.json",manifest)
    issued = archive.getvalue()
    address = "TWghcrYS13927Lf45hsKCRAdj3MrJaS2tH"
    document = {"title":"Test case", "notes":"first", "addresses":[{"address":address,"chain":"tron"}],
                "snapshots":[], "positions":{}}
    payload = json.dumps({"id": report, "chain":"tron", "address":address})
    with connect(source) as db:
        db.execute("insert into wallet_check_snapshots values (%s,%s,%s,now()+interval '7 days')",(report, payload, sha(payload.encode())))
        db.execute("insert into wallet_reports(id,owner_id,address,chain,report,digest,generated_at) values (%s,%s,%s,'tron',%s,%s,now())",
                   (report,owner,address,Jsonb(json.loads(payload)),sha(payload.encode())))
        db.execute("insert into wallet_cases(id,owner_id,title,current_version) values (%s,%s,'Test case',2)",(case,owner))
        for version in (1,2):
            doc = {**document,"notes":"first" if version == 1 else "second"}
            db.execute("insert into wallet_case_versions(case_id,version,document) values (%s,%s,%s)",(case,version,Jsonb(doc)))
        db.execute("insert into wallet_case_packages values (%s,1,'ru',%s,%s,%s)",
                   (case,base64.b64encode(issued).decode(),sha(issued),sha(manifest)))
        db.execute("insert into wallet_assistant_threads(case_id,version,id,title) values (%s,2,%s,'Saved thread')",(case,thread))
        db.execute("insert into wallet_assistant_questions(case_id,version,request_id,thread_id,question) values (%s,2,%s,%s,'{}')",
                   (case,uuid4(),thread))

    key = root / "identity"
    subprocess.run(["age-keygen","-o",str(key)],check=True,stderr=subprocess.DEVNULL)
    recipient = subprocess.check_output(["age-keygen","-y",str(key)],text=True).strip()
    backup_file = root / "recovery.age"
    def command(name, args, ok=True):
        p=subprocess.run([sys.executable,str(HERE/"cases.py"),*map(str,args)],capture_output=True,text=True,env={**env,"PGDATABASE":name})
        if ok and p.returncode:
            raise RuntimeError(p.stderr)
        if not ok and not p.returncode:
            raise AssertionError("Expected refusal")
        return p.stdout if ok else p.stderr

    backup = ["backup",backup_file,"--recipient",recipient]
    checksum = command(source,backup).split()[-1]
    assert sha(backup_file.read_bytes()) == checksum
    assert "already exists" in command(source,backup,False)
    restore = ["restore",backup_file,"--identity",key,"--sha256",checksum,"--target-db",target]
    corrupted = root / "corrupt.age"
    damaged = bytearray(backup_file.read_bytes())
    damaged[len(damaged)//2] ^= 1
    corrupted.write_bytes(damaged)
    assert "checksum mismatch" in command(target,[restore[0],corrupted,*restore[2:]],False)
    assert "name mismatch" in command(source,restore,False)
    assert "23503" in command(target,restore,False)  # owner UUID is a prerequisite, not a recreated identity
    with connect(target) as db:
        assert db.execute("select count(*) from wallet_check_snapshots").fetchone()[0] == 0
        db.execute("insert into auth.users values (%s)",(owner,))
    # Re-encrypt a changed row. The independent table digest must still reject it.
    original = subprocess.check_output(["age", "-d", "-i", str(key), str(backup_file)])
    altered = io.BytesIO()
    with ZipFile(io.BytesIO(original)) as archive, ZipFile(altered, "w") as forged:
        for entry in archive.namelist():
            data = archive.read(entry)
            if entry == "wallet_cases.jsonl":
                row = json.loads(data)
                row["title"] = "Changed after backup"
                data = (json.dumps(row) + "\n").encode()
            forged.writestr(entry, data)
    changed = root / "changed.age"
    subprocess.run(["age", "-r", recipient, "-o", str(changed)], input=altered.getvalue(), check=True)
    wrong_content = ["restore", changed, "--identity", key, "--sha256", sha(changed.read_bytes()), "--target-db", target]
    assert "Restored rows differ" in command(target, wrong_content, False)
    with connect(target) as db:
        assert db.execute("select count(*) from wallet_cases").fetchone()[0] == 0
    print(command(target,restore).strip())
    assert "already contains" in command(target,restore,False)
    with connect(target) as db:
        assert db.execute("select document->>'notes' from wallet_case_versions where case_id=%s order by version",(case,)).fetchall()==[("first",),("second",)]
        assert db.execute("select payload from wallet_check_snapshots where id=%s",(report,)).fetchone()[0] == payload
        assert base64.b64decode(db.execute("select archive_base64 from wallet_case_packages where case_id=%s",(case,)).fetchone()[0]) == issued
        seq=db.execute("insert into wallet_assistant_questions(case_id,version,request_id,thread_id,question) values (%s,2,%s,%s,'{}') returning seq",
                       (case,uuid4(),thread)).fetchone()[0]
        assert seq == 2
    print("Corrupt file, wrong target, missing owner and nonempty destination refused; verified rollback, both versions and next identity value.")


def main():
    pg = Path(os.environ["PG_BIN"])
    for key in tuple(os.environ):
        if key.startswith("PG") and key != "PG_BIN":
            os.environ.pop(key)
    with tempfile.TemporaryDirectory(prefix="wc-drill-", dir="/tmp") as temp:
        root = Path(temp)
        dbdir = str(root / "data")
        env = {**os.environ,"PGHOST":temp,"PGPORT":"57483","PGUSER":"postgres"}
        # Keep the disposable cluster on a private Unix socket, with no TCP listener.
        subprocess.run([pg/"initdb","-D",dbdir,"-U","postgres","--auth=trust","--encoding=UTF8","--locale=C"],check=True,stdout=subprocess.DEVNULL)
        subprocess.run([pg/"pg_ctl","-D",dbdir,"-o",f"-c listen_addresses='' -k {temp} -p 57483","-l",str(root/"server.log"),"-w","start"],check=True)
        try:
            drill(root,env)
        finally:
            subprocess.run([pg/"pg_ctl","-D",dbdir,"-m","fast","-w","stop"],check=True)


if __name__ == "__main__":
    main()

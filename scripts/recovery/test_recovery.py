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
DROP = "20261216140000_drop_unused_tables.sql"
# The table list before DROP removed case reviews and demo transfer workspaces. Backups made with it must still restore.
OLD_TABLES = (
    "wallet_check_snapshots", "wallet_reports", "wallet_transaction_analyses",
    "wallet_cases", "wallet_case_versions", "wallet_deep_check_jobs", "wallet_case_reviews",
    "wallet_assistant_threads", "wallet_assistant_questions", "wallet_case_packages",
    "wallet_personal_addresses", "wallet_monitors", "wallet_monitor_events",
    "wallet_monitor_alert_history", "wallet_monitor_seen_transactions", "wallet_demo_transfer_workspaces",
)
# cases.py as the previous release ran it: the same code with the old table list, before the journal existed.
OLD_RELEASE = ("import sys; sys.path.insert(0, %r); import cases; cases.TABLES = %r; cases.check_journal = lambda db: []; cases.main()"
               % (str(HERE), OLD_TABLES))
C1 = "20261217020000_core_audit.sql"
# cases.py of the release before C1. A backup made before C1 restores with it into a database at that migration level;
# the migrations from C1 on, in name order (docs/RELEASE.ru.md), then add the sums and the journal (README.ru.md). Its
# list still had the two alert tables of C2.
PRE_C1_TABLES = tuple(t for t in OLD_TABLES if t not in ("wallet_case_reviews", "wallet_demo_transfer_workspaces")) + ("core_budget",)
PRE_C1_RELEASE = ("import sys; sys.path.insert(0, %r); import cases; cases.TABLES = %r; cases.main()" % (str(HERE), PRE_C1_TABLES))
# A radar signal of contract §6 for the C2 tables: emit_signal opens its task and writes one journal row.
SIGNAL = {"v": 1, "source": "monitor", "sourceRef": {"kind": "report", "id": str(uuid4()), "sha256": "a" * 64}, "kind": "wallet.risk_changed",
          "rule": {"code": "monitor.flag", "version": 1}, "coRules": [], "severity": "medium", "dataKind": "synthetic",
          "subjects": ["wallet:tron:TWghcrYS13927Lf45hsKCRAdj3MrJaS2tH"], "occurredAt": None, "detectedAt": "2026-12-17T00:00:00.000Z",
          "coverage": {"state": "complete", "notes": []}, "dedupeKey": "drill:" + str(uuid4()), "groupKey": "wallet:tron:TWghcrYS13927Lf45hsKCRAdj3MrJaS2tH",
          "facts": {"level": "medium", "score": 40, "reasons": [{"kind": "flag", "code": "MIXER_EXPOSURE"}]}}


def drill(root, env):
    source, target, older = "case_source", "case_restored", "case_restored_old"
    owner, case, report, thread = [str(uuid4()) for _ in range(4)]
    def connect(name, **options):
        return psycopg.connect(host=env["PGHOST"], port=env["PGPORT"], user="postgres", dbname=name, **options)

    with connect("postgres", autocommit=True) as db:
        db.execute("create role anon; create role authenticated; create role service_role bypassrls")
        db.execute("create database case_source")
        db.execute("create database case_restored")
        db.execute("create database case_restored_old")
    migrations = sorted(MIGRATIONS.glob("*.sql"))
    for name in [source, target, older]:
        with connect(name) as db:
            db.execute("""create schema auth; create table auth.users(id uuid primary key);
                       create function auth.uid() returns uuid language sql stable as $$
                       select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$""")
            # The source stops before DROP until a backup with the old table list is taken from it; the older target
            # stops before C1, where that backup restores.
            for migration in migrations:
                if (name != source or migration.name < DROP) and (name != older or migration.name < C1):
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
        db.execute("insert into wallet_case_reviews(id,case_id,case_version,owner_id,reviewer_email) values (%s,%s,1,%s,'reviewer@example.com')",
                   (uuid4(),case,owner))
        db.execute("insert into wallet_demo_transfer_workspaces values (%s,1,'{}')",(owner,))

    key = root / "identity"
    subprocess.run(["age-keygen","-o",str(key)],check=True,stderr=subprocess.DEVNULL)
    recipient = subprocess.check_output(["age-keygen","-y",str(key)],text=True).strip()
    backup_file = root / "recovery.age"
    def command(name, args, ok=True, program=(str(HERE/"cases.py"),)):
        p=subprocess.run([sys.executable,*program,*map(str,args)],capture_output=True,text=True,env={**env,"PGDATABASE":name})
        if ok and p.returncode:
            raise RuntimeError(p.stderr)
        if not ok and not p.returncode:
            raise AssertionError("Expected refusal")
        return p.stderr + p.stdout if ok else p.stderr

    old_file = root / "before-drop.age"
    old_checksum = command(source,["backup",old_file,"--recipient",recipient],program=("-P","-c",OLD_RELEASE)).split()[-1]
    with connect(source) as db:
        for migration in migrations:
            if migration.name >= DROP:
                db.execute(migration.read_text())
        # The backup keeps a pool row of core_budget; a guest network row is deleted after two days and stays out.
        db.execute("insert into core_budget(pool, day, cap) values ('guest', current_date, 0)")
        db.execute("insert into core_budget(pool, day, subject, used) values ('guest', current_date, %s, 1)", ("a" * 64,))
        # C1: the migration filled the sums and wrote one backfill row; a close adds a decision row to the chain.
        assert db.execute("select public.transition_case(%s, 'owner', %s, 0, 'close', %s)",
                          (owner, case, Jsonb({"disposition": "insufficient_data", "reason": "Not enough data to decide the case"}))).fetchone()[0] == "saved"
        # C2: a signal and the task it opened go into the backup with the journal row of that task.
        assert db.execute("select public.emit_signal(%s, (%s::jsonb)::text)->>'result'", (owner, json.dumps(SIGNAL))).fetchone()[0] == "stored"
    backup = ["backup",backup_file,"--recipient",recipient]
    checksum = command(source,backup).split()[-1]
    assert sha(backup_file.read_bytes()) == checksum
    assert "already exists" in command(source,backup,False)
    # A head recorded outside the site: the backup goes on while that row keeps its hash and stops when not (review F4).
    with connect(source) as db:
        seq, head = db.execute("select seq, hash from core_audit_log where owner_id=%s order by seq desc limit 1",(owner,)).fetchone()
    assert "Journal head" in command(source,["backup",root/"with-head.age","--recipient",recipient,"--expect-head",f"{seq}:{head}"])
    assert "no longer has the recorded hash" in command(source,["backup",root/"wrong-head.age","--recipient",recipient,
                                                               "--expect-head",f"{seq}:{'0'*64}"],False)
    assert not (root/"wrong-head.age").exists()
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
    # A changed journal row: the trigger computes its chain again during the restore and refuses it (WC409).
    altered = io.BytesIO()
    with ZipFile(io.BytesIO(original)) as archive, ZipFile(altered, "w") as forged:
        for entry in archive.namelist():
            data = archive.read(entry)
            if entry == "core_audit_log.jsonl":
                rows = [json.loads(line) for line in data.decode().splitlines()]
                rows[-1]["detail"] = rows[-1]["detail"].replace("insufficient_data", "false_positive_data")
                data = "".join(json.dumps(row) + "\n" for row in rows).encode()
            forged.writestr(entry, data)
    subprocess.run(["age", "-r", recipient, "-o", str(changed)], input=altered.getvalue(), check=True)
    wrong_journal = ["restore", changed, "--identity", key, "--sha256", sha(changed.read_bytes()), "--target-db", target]
    assert "WC409" in command(target, wrong_journal, False)
    with connect(target) as db:
        assert db.execute("select count(*) from core_audit_log").fetchone()[0] == 0
    print(command(target,restore).strip())
    assert "already contains" in command(target,restore,False)
    with connect(target) as db:
        assert db.execute("select document->>'notes' from wallet_case_versions where case_id=%s order by version",(case,)).fetchall()==[("first",),("second",)]
        assert db.execute("select payload from wallet_check_snapshots where id=%s",(report,)).fetchone()[0] == payload
        assert base64.b64decode(db.execute("select archive_base64 from wallet_case_packages where case_id=%s",(case,)).fetchone()[0]) == issued
        seq=db.execute("insert into wallet_assistant_questions(case_id,version,request_id,thread_id,question) values (%s,2,%s,%s,'{}') returning seq",
                       (case,uuid4(),thread)).fetchone()[0]
        assert seq == 2
        assert db.execute("select pool, subject, cap from core_budget").fetchall() == [("guest", "", 0)]
        assert db.execute("select status, disposition, rev from wallet_cases").fetchall() == [("closed", "insufficient_data", 1)]
        assert db.execute("select array_agg(sha256_basis order by version) from wallet_case_versions").fetchone()[0] == ["as_found", "as_found"]
        assert db.execute("select array_agg(action order by seq) from core_audit_log").fetchone()[0] == ["evidence.backfill", "case.close", "task.open"]
        check = db.execute("select public.verify_core_audit(%s, 1)", (owner,)).fetchone()[0]
        assert check["ok"] and check["checked"] == 3, check
        assert db.execute("select t.kind, t.signal_count, s.body::jsonb = %s from core_tasks t join core_signals s on s.task_id = t.id",
                          (Jsonb(SIGNAL),)).fetchall() == [("triage", 1, True)]
    print("Corrupt file, wrong target, missing owner and nonempty destination refused; verified rollback, both versions and next identity value.")

    # The backup taken before DROP restores into a database without the removed tables. Any other unknown table is refused.
    plain = subprocess.check_output(["age", "-d", "-i", str(key), str(old_file)])
    extra = io.BytesIO()
    with ZipFile(io.BytesIO(plain)) as archive, ZipFile(extra, "w") as forged:
        manifest = json.loads(archive.read("manifest.json"))
        manifest["tables"]["wallet_unknown"] = manifest["tables"]["wallet_case_reviews"]
        for entry in archive.namelist():
            forged.writestr(entry, json.dumps(manifest) if entry == "manifest.json" else archive.read(entry))
        forged.writestr("wallet_unknown.jsonl", archive.read("wallet_case_reviews.jsonl"))
    unknown = root / "unknown.age"
    subprocess.run(["age", "-r", recipient, "-o", str(unknown)], input=extra.getvalue(), check=True)
    pre_c1 = ("-P", "-c", PRE_C1_RELEASE)
    refused = command(older, ["restore", unknown, "--identity", key, "--sha256", sha(unknown.read_bytes()), "--target-db", older], False,
                      program=pre_c1)
    assert "Unsupported backup schema" in refused
    with connect(older) as db:
        db.execute("insert into auth.users values (%s)",(owner,))
    # This release does not take a backup that still lists the alert tables: their rows would be lost (C2).
    assert "Unsupported backup schema" in command(older, ["restore", old_file, "--identity", key, "--sha256", old_checksum, "--target-db", older], False)
    restored = command(older, ["restore", old_file, "--identity", key, "--sha256", old_checksum, "--target-db", older], program=pre_c1)
    for table in ("wallet_case_reviews", "wallet_demo_transfer_workspaces"):
        assert f"Warning: skipped table {table} (removed by {DROP}), rows not restored: 1" in restored, restored
    assert "Warning: table core_budget is not in this backup" in restored, restored
    print(restored.strip())
    with connect(older) as db:
        assert db.execute("select to_regclass('public.wallet_case_reviews'), to_regclass('public.wallet_demo_transfer_workspaces')").fetchone() == (None, None)
        assert db.execute("select count(*) from core_budget").fetchone()[0] == 0
        assert db.execute("select document->>'notes' from wallet_case_versions where case_id=%s order by version",(case,)).fetchall()==[("first",),("second",)]
        assert base64.b64decode(db.execute("select archive_base64 from wallet_case_packages where case_id=%s",(case,)).fetchone()[0]) == issued
        # Then every migration from C1 on, in name order: the sums 'as_found', one backfill row, and a chain that holds.
        for migration in migrations:
            if migration.name >= C1:
                db.execute(migration.read_text())
        assert db.execute("select count(*) from wallet_case_versions where sha256_basis = 'as_found'").fetchone()[0] == 2
        assert db.execute("select array_agg(action) from core_audit_log").fetchone()[0] == ["evidence.backfill"]
        assert db.execute("select public.verify_core_audit(%s, 1)", (owner,)).fetchone()[0]["ok"]
    print("A backup with the removed tables restored without them; one with an unknown table refused.")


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

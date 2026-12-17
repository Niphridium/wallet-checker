"""Back up saved Nexus investigation data and restore it into an empty database."""
import argparse
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED

import psycopg
from psycopg import sql

# Dependency order. Derived search indexes are populated by the target database triggers.
TABLES = (
    "wallet_check_snapshots", "wallet_reports", "wallet_transaction_analyses",
    "wallet_cases", "wallet_case_versions", "wallet_deep_check_jobs",
    "wallet_assistant_threads", "wallet_assistant_questions", "wallet_case_packages",
    "wallet_personal_addresses", "wallet_monitors",
    "wallet_monitor_seen_transactions",
    "core_budget",
    # The uploaded market files of 20261217050000_market_batches.sql, before the signals that point at their lines.
    "market_batches",
    # Signals and tasks of 20261217030000_core_signals_tasks.sql: a task before the signals it holds. They replace the two
    # alert tables that 20261217070200_drop_alerts.sql removed. A backup made before C2 still lists those tables, so this
    # release refuses it: restore it with the release of its time into a database before C2, then apply the later
    # migrations in name order (docs/RELEASE.ru.md), which keep every alert as a signal or a journal row and reconcile
    # their numbers (README.ru.md).
    "core_tasks", "core_signals",
    # Schemes, their versions and runs (20261217040000_relay_flows.sql). A version and a segment keep their sums: the
    # database checks each text against its sum, and derives the columns of a segment from its text again.
    "flow_defs", "flow_versions", "flow_runs",
    # The journal of 20261217020000_core_audit.sql, after the rows it describes. A restore writes it as the owner of the
    # table: each row keeps its time and the trigger computes its chain again, so a changed row stops the restore.
    "core_audit_log",
)
# Removed by 20261216140000_drop_unused_tables.sql. Older backups still list them; restore skips their rows with a warning.
RETIRED = ("wallet_case_reviews", "wallet_demo_transfer_workspaces")
# Added by 20261217010000_core_budget.sql, 20261217040000_relay_flows.sql and 20261217050000_market_batches.sql. Older
# backups do not list them; restore leaves them empty, so the default limits apply and there are no schemes and no market
# files. The tables of C2 are not here: a backup without them is older than C2 and still lists the alert tables, which this
# release refuses (above).
ADDED = ("core_budget", "flow_defs", "flow_versions", "flow_runs", "market_batches")
# Guest network rows are deleted after two days by the daily job. A backup keeps only the pool rows (caps and counters).
ROWS = {"core_budget": sql.SQL(" where subject = ''")}
# The transaction that wrote a journal row is not part of the record (outside its hash): a restore writes it again,
# so an old number never matches a new transaction (security review of C1, F3).
OMIT = {"core_audit_log": sql.SQL(" - 'xact'")}
FORMAT = "wallet-checker-investigations-v1"
DRAFT_SCOPE = "Server-committed versions only. Unsynced browser drafts and local storage are excluded."


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def check_package(row):
    raw = base64.b64decode(row["archive_base64"], validate=True)
    require(digest(raw) == row["archive_sha256"], "Issued ZIP checksum mismatch")
    with ZipFile(io.BytesIO(raw)) as package:
        require(sum(e.file_size for e in package.infolist()) <= 101 * 1024 * 1024, "Issued ZIP is too large")
        manifest = package.read("manifest.json")
        require(digest(manifest) == row["manifest_sha256"], "Issued manifest checksum mismatch")
        info = json.loads(manifest)
        require((info["caseId"], info["version"], info["lang"]) == (row["case_id"], row["version"], row["lang"]),
                "Issued ZIP belongs to a different version")
        expected = ["manifest.json"] + [entry["name"] for entry in info["files"]]
        require(len(expected) == len(set(expected)) and sorted(expected) == sorted(package.namelist()), "Invalid issued ZIP contents")
        required_files = {"dossier.pdf", "dossier.json", "dossier.csv", "history.json", "metrics.json"}
        require(info.get("scope") == "saved-case" and required_files.issubset(expected), "Incomplete issued dossier")
        dossier = json.loads(package.read("dossier.json"))
        require((dossier.get("caseId"), dossier.get("version")) == (row["case_id"], row["version"]),
                "Issued dossier belongs to a different version")
        for entry in info["files"]:
            payload = package.read(entry["name"])
            require(len(payload) == entry["size"] and digest(payload) == entry["sha256"], "Damaged file inside issued ZIP")


def schema(db, table):
    columns = db.execute("""select column_name, udt_name, is_generated, identity_generation from information_schema.columns
                         where table_schema='public' and table_name=%s order by ordinal_position""", (table,)).fetchall()
    keys = db.execute("""select a.attname from pg_index i cross join lateral unnest(i.indkey) with ordinality k(num,pos)
                      join pg_attribute a on a.attnum=k.num and a.attrelid=i.indrelid
                      where i.indrelid=%s::regclass and i.indisprimary order by k.pos""", ("public." + table,)).fetchall()
    require(columns and keys, "Missing schema or primary key for " + table)
    return {"columns": [list(c) for c in columns], "keys": [r[0] for r in keys]}


def rows_digest(db, table, spec, out=None):
    statement = sql.SQL("select (to_jsonb(t){})::text from {} t{} order by {}").format(
        OMIT.get(table, sql.SQL("")), sql.Identifier("public", table), ROWS.get(table, sql.SQL("")),
        sql.SQL(",").join(map(sql.Identifier, spec["keys"])))
    count, check = 0, hashlib.sha256()
    with db.cursor(name="backup_rows") as cur:
        cur.execute(statement)
        for (line,) in cur:
            data = (line + "\n").encode()
            if table == "wallet_check_snapshots":
                snapshot = json.loads(line)
                require(digest(snapshot["payload"].encode()) == snapshot["digest"], "Saved report checksum mismatch")
            if table == "wallet_case_packages":
                check_package(json.loads(line))
            if table == "market_batches":
                batch = json.loads(line)
                require(digest(batch["body"].encode()) == batch["sha256"], "Market file checksum mismatch")
            if out is not None:
                out.write(data)
            check.update(data)
            count += 1
    return {"count": count, "sha256": check.hexdigest()}


def check_history(db):
    missing = db.execute("""select c.id from public.wallet_cases c left join public.wallet_case_versions v on c.id=v.case_id
                         group by c.id,c.current_version having min(v.version) is distinct from 1 or
                         count(v.version)<>c.current_version or max(v.version)<>c.current_version limit 1""").fetchone()
    require(not missing, "Incomplete case version history")


def check_journal(db):
    """Each owner's journal chain holds, and each saved case version and report still gives its stored sum (C-34).
    Answers the head of each chain: owner, row number and hash, to record outside the database."""
    owners = db.execute("""select owner_id from public.core_audit_log union select owner_id from public.wallet_cases
                        union select owner_id from public.wallet_reports order by 1""").fetchall()
    heads = []
    for (owner,) in owners:
        start, head = 1, None
        while start is not None:
            (result,) = db.execute("select public.verify_core_audit(%s, %s)", (owner, start)).fetchone()
            require(result["ok"], "Journal chain does not hold at row %s" % result.get("brokenAt"))
            start, head = result.get("next"), result.get("head")
        (sums,) = db.execute("select public.verify_evidence_digests(%s)", (owner,)).fetchone()
        require(not sums["mismatches"], "Saved evidence no longer gives its sum: " + json.dumps(sums["mismatches"]))
        if head:
            heads.append("%s %d %s" % (owner, head["seq"], head["hash"]))
    return heads


def check_head(db, expected):
    """A journal head recorded outside the database, (row, hash), still has that hash (security review of C1, F4)."""
    require(db.execute("select 1 from public.core_audit_log where seq = %s and hash = %s", expected).fetchone(),
            "Journal row %d no longer has the recorded hash" % expected[0])


def settings(db):
    db.execute("set local time zone 'UTC'")
    db.execute("set local datestyle='ISO, YMD'")
    db.execute("set local row_security=off")
    db.execute("set local search_path=pg_catalog,public")


def backup(args):
    require(not args.file.exists(), "Output file already exists")
    with tempfile.NamedTemporaryFile(dir=args.file.parent) as encrypted:
        # Stream plaintext into age; only encrypted bytes are published.
        with subprocess.Popen(["age", "--encrypt", "--recipient", args.recipient], stdin=subprocess.PIPE, stdout=encrypted) as age:
            try:
                with psycopg.connect("") as db, ZipFile(age.stdin, "w", ZIP_DEFLATED, allowZip64=True) as archive:
                    db.execute("set transaction isolation level repeatable read read only")
                    settings(db)
                    check_history(db)
                    heads = check_journal(db)
                    if args.expect_head:
                        check_head(db, args.expect_head)
                    manifest = {"format": FORMAT, "drafts": DRAFT_SCOPE, "tables": {}}
                    for table in TABLES:
                        spec = schema(db, table)
                        with archive.open(table + ".jsonl", "w", force_zip64=True) as member:
                            manifest["tables"][table] = {**spec, **rows_digest(db, table, spec, member)}
                    archive.writestr("manifest.json", json.dumps(manifest))
            finally:
                age.stdin.close()
            require(age.wait() == 0, "Encryption failed")
        encrypted.seek(0)
        checksum = hashlib.file_digest(encrypted, "sha256").hexdigest()
        os.fsync(encrypted.fileno())
        os.link(encrypted.name, args.file)  # Atomic publication, never replaces an existing backup.
    for head in heads:
        print("Journal head (owner, row, hash)", head)
    print("Encrypted backup SHA-256", checksum)


def restore(args):
    with args.file.open("rb") as source, tempfile.TemporaryFile() as plain:
        require(hashlib.file_digest(source, "sha256").hexdigest() == args.sha256.lower(), "Backup checksum mismatch")
        source.seek(0)
        subprocess.run(["age", "--decrypt", "--identity", str(args.identity)], stdin=source, stdout=plain, check=True)
        plain.seek(0)
        with ZipFile(plain) as archive, psycopg.connect("") as db:
            manifest = json.loads(archive.read("manifest.json"))
            listed = set(manifest.get("tables", ()))
            skipped = sorted(listed - set(TABLES))
            present = [table for table in TABLES if table in listed]
            missing = [table for table in TABLES if table not in listed]
            require(manifest.get("format") == FORMAT and set(missing) <= set(ADDED) and set(skipped) <= set(RETIRED), "Unsupported backup schema")
            require(sorted(archive.namelist()) == sorted(["manifest.json"] + [t + ".jsonl" for t in listed]), "Invalid backup contents")
            for table in skipped:
                print("Warning: skipped table %s (removed by 20261216140000_drop_unused_tables.sql), rows not restored: %d"
                      % (table, manifest["tables"][table]["count"]), file=sys.stderr)
            for table in missing:
                print("Warning: table %s is not in this backup (made before the migration that added it), it stays empty"
                      % table, file=sys.stderr)
            settings(db)
            require(db.execute("select current_database()").fetchone()[0] == args.target_db, "Target database name mismatch")
            db.execute("set local lock_timeout='5s'")
            db.execute(sql.SQL("lock table {} in access exclusive mode").format(
                sql.SQL(",").join(sql.Identifier("public", table) for table in TABLES)))
            for table in TABLES:
                ident = sql.Identifier("public", table)
                require(not db.execute(sql.SQL("select 1 from {} limit 1").format(ident)).fetchone(), "Target already contains " + table)
                if table in listed:
                    signature = schema(db, table)
                    require(all(manifest["tables"][table].get(k) == v for k,v in signature.items()), "Schema mismatch: " + table)
            db.execute("create temporary table recovery_rows (ordinal bigint generated always as identity, data jsonb not null) on commit drop")
            for table in present:
                spec = manifest["tables"][table]
                with archive.open(table + ".jsonl") as member, db.cursor() as cur:
                    with cur.copy("copy pg_temp.recovery_rows(data) from stdin") as copy:
                        for line in member:
                            copy.write_row((line.decode("utf-8"),))
                ident = sql.Identifier("public", table)
                names = [name for name, _, generated, _ in spec["columns"] if generated == "NEVER"]
                columns = sql.SQL(",").join(map(sql.Identifier, names))
                values = sql.SQL(",").join(sql.Identifier("t", name) for name in names)
                db.execute(sql.SQL("insert into {} ({}) overriding system value select {} from pg_temp.recovery_rows r "
                                   "cross join lateral jsonb_populate_record(null::{},r.data) t order by r.ordinal").format(
                                       ident, columns, values, ident))
                db.execute("truncate pg_temp.recovery_rows")
            check_history(db)
            for table in present:
                spec = manifest["tables"][table]
                actual = rows_digest(db, table, spec)
                require(all(spec.get(k) == v for k,v in actual.items()), "Restored rows differ: " + table)
            # The sequence restart participates in the transaction, unlike setval().
            next_seq = db.execute("select coalesce(max(seq),0)+1 from public.wallet_assistant_questions").fetchone()[0]
            db.execute(sql.SQL("alter sequence public.wallet_assistant_questions_seq_seq restart with {}").format(sql.Literal(next_seq)))
    print("Restored and verified", manifest["tables"]["wallet_cases"]["count"], "cases,",
          manifest["tables"]["wallet_case_versions"]["count"], "versions,",
          manifest["tables"]["wallet_case_packages"]["count"], "issued ZIP files and",
          manifest["tables"].get("core_audit_log", {}).get("count", 0), "journal rows.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    create = commands.add_parser("backup")
    create.add_argument("file", type=Path)
    create.add_argument("--recipient", required=True)
    create.add_argument("--expect-head", metavar="ROW:HASH", help="a journal head recorded earlier; the backup stops if that row no longer has that hash",
                        type=lambda s: (int(s.split(":")[0]), s.split(":")[1]) if re.fullmatch(r"[1-9][0-9]{0,14}:[0-9a-f]{64}", s)
                        else parser.error("Invalid journal head, expected ROW:HASH"))
    load = commands.add_parser("restore")
    load.add_argument("file", type=Path)
    load.add_argument("--identity", type=Path, required=True)
    load.add_argument("--sha256", required=True, type=lambda s: s if re.fullmatch(r"[a-fA-F0-9]{64}",s) else parser.error("Invalid SHA-256"))
    load.add_argument("--target-db", required=True)
    args = parser.parse_args()
    (backup if args.action == "backup" else restore)(args)


if __name__ == "__main__":
    try:
        main()
    except psycopg.Error as error:
        # Database errors can include actual rows. Log only a diagnostic code.
        sys.exit("Database operation failed (SQLSTATE %s). No restore committed." % (error.sqlstate or "connection"))
    except (ValueError, OSError, BadZipFile, subprocess.SubprocessError) as error:
        sys.exit(str(error))

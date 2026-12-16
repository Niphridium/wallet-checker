"""Dry run of the archive (wave C1): which closed cases marked «в архиве» could move to an encrypted file on the Mac,
which runs of schemes older than 12 months no case cites (wave D1a), which market files none of whose situations lies in
a case (wave MS1), and how much of each owner's journal would go
with them. It reads archive.sql in one read-only transaction and prints the answer. It changes nothing: moving rows to a
file and removing them is not built."""
import argparse
from pathlib import Path
import sys

import psycopg

QUERIES = Path(__file__).with_name("archive.sql")
MiB = 1024 * 1024


def named_queries():
    """The queries of archive.sql by their `-- name:` line."""
    parts = QUERIES.read_text(encoding="utf-8").split("-- name: ")[1:]
    return {part.split("\n", 1)[0].strip(): part.split("\n", 1)[1] for part in parts}


def main():
    argparse.ArgumentParser(description=__doc__).parse_args()
    queries = named_queries()
    with psycopg.connect("") as db:
        # Read only: the database refuses any write in this transaction, whatever the queries say.
        db.execute("set transaction isolation level repeatable read read only")
        db.execute("set local time zone 'UTC'")
        cases = db.execute(queries["cases"]).fetchall()
        journal = db.execute(queries["journal"]).fetchall()
        runs = db.execute(queries["runs"]).fetchall()
        batches = db.execute(queries["market"]).fetchall()
        db.rollback()
    print("Dry run: nothing was moved or deleted.")
    print("Cases that could go to the file: %d, %.1f MB" % (len(cases), sum(row[6] for row in cases) / MiB))
    for owner, case, disposition, updated, versions, packages, size in cases:
        print("  %s  case %s  %s  closed %s  versions %d  issued ZIP %d  %.2f MB"
              % (owner, case, disposition, updated.strftime("%Y-%m-%d"), versions, packages, size / MiB))
    print("Scheme runs that could go to the file: %d, %.1f MB" % (len(runs), sum(row[6] for row in runs) / MiB))
    for owner, run, flow, version, created, segments, size in runs:
        print("  %s  run %s  scheme %s version %d  started %s  segments %d  %.2f MB"
              % (owner, run, flow, version, created.strftime("%Y-%m-%d"), segments, size / MiB))
    print("Market files that could go to the file: %d, %.1f MB" % (len(batches), sum(row[4] for row in batches) / MiB))
    for owner, batch, received, items, size in batches:
        print("  %s  market file %s  received %s  situations %d  %.2f MB" % (owner, batch, received.strftime("%Y-%m-%d"), items, size / MiB))
    for owner, rows, through, size in journal:
        print("  %s  journal rows 1-%s could follow them (%d rows, %.2f MB)" % (owner, through or 0, rows, size / MiB)
              if rows else "  %s  journal: no row can follow yet" % owner)


if __name__ == "__main__":
    try:
        main()
    except psycopg.Error as error:
        # Database errors can include actual rows. Print only a diagnostic code.
        sys.exit("Database operation failed (SQLSTATE %s). Nothing changed." % (error.sqlstate or "connection"))

"""Replay PostgreSQL recovery schedules on a fresh, loopback-only cluster."""

import argparse
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import subprocess
import tempfile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pg-bin", type=Path, help="directory with initdb, pg_ctl and psql")
    parser.add_argument("--tmp-dir", type=Path, help="parent for the disposable cluster")
    parser.add_argument("--case", choices=("durable-replay", "journal-parity", "failed-batch",
                                          "authority-restart", "checkpoint-parity"),
                        help="run only one recovery drill (default: all cases)")
    args = parser.parse_args()
    tools = {}
    for name in ("initdb", "pg_ctl", "psql", "node"):
        binary = shutil.which(str(args.pg_bin / name) if args.pg_bin and name != "node" else name)
        if not binary:
            parser.error(f"Missing {name}. Supply --pg-bin or put it on PATH.")
        tools[name] = binary

    authority = Path(__file__).resolve().parents[1]
    # Do not inherit credentials, a hosted URL, PG* options or a deploy configuration.
    env = {k: os.environ[k] for k in (
        "PATH", "SystemRoot", "WINDIR", "LANG", "LC_ALL", "TMP", "TEMP", "TMPDIR",
        "LD_LIBRARY_PATH", "ESBUILD_BINARY_PATH",
    ) if k in os.environ}
    password = secrets.token_hex(24)
    with tempfile.TemporaryDirectory(prefix="bim-group-recovery-", dir=args.tmp_dir) as tmp:
        root = Path(tmp)
        data = root / "pgdata"
        pwfile = root / "password"
        pwfile.write_text(password + "\n", encoding="ascii")
        pwfile.chmod(0o600)
        subprocess.run([tools["initdb"], "-D", data, "-U", "drill", "--auth=scram-sha-256",
                        f"--pwfile={pwfile}", "--no-locale", "-E", "UTF8"], env=env, check=True, timeout=60)
        pwfile.unlink()
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        log = root / "postgres.log"
        ctl = [tools["pg_ctl"], "-w", "-t", "20", "-D", data]
        options = f"-h 127.0.0.1 -p {port} -c unix_socket_directories='' -c fsync=on -c synchronous_commit=on"
        dbname = "formal_recovery_drill"
        pgenv = dict(env, PGHOST="127.0.0.1", PGPORT=str(port), PGUSER="drill", PGPASSWORD=password)
        drillenv = dict(env, BIM_FORMAL_RECOVERY_DRILL_URL=f"postgresql://drill:{password}@127.0.0.1:{port}/{dbname}")

        def psql(*flags, db=dbname):
            subprocess.run([tools["psql"], "-XqAt", "-v", "ON_ERROR_STOP=1", "-d", db, *flags],
                           env=pgenv, cwd=authority, check=True, timeout=45)

        try:
            subprocess.run([*ctl, "-l", log, "-o", options, "start"], env=env, check=True, timeout=25)
            psql("-c", f"create database {dbname}", db="postgres")
            migrations = authority / "db"
            for path in sorted((migrations / "local").glob("*.sql")):
                psql("-1", "-f", str(path))
            # The disposable identity shim and hosted migrations share an ordered baseline.
            files = [*(migrations / "disposable").glob("20261017000000_*.sql"),
                     *(migrations / "migrations").glob("*.sql")]
            if not files:
                raise RuntimeError("The authority database migrations were not found.")
            for path in sorted(files, key=lambda p: p.name):
                psql("-1", "-f", str(path))
            psql("-c", "create schema formal_recovery_fixture")
            psql("-c", "select version()")
            case = [args.case] if args.case else []
            command = [tools["node"], "--import", "tsx", "drills/group-commit-recovery.ts", *case]
            grouped = os.name == "posix"
            with subprocess.Popen(command, env=drillenv, cwd=authority, start_new_session=grouped) as drill:
                try:
                    code = drill.wait(timeout=180)
                    if code:
                        raise subprocess.CalledProcessError(code, command)
                finally:
                    # The group contains only the drill and the authority processes it started.
                    # Tear it down even if the driver timed out before it could close its server.
                    if grouped:
                        try:
                            os.killpg(drill.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                    elif drill.poll() is None:
                        drill.kill()
        except Exception:
            if log.is_file():
                print(log.read_text(encoding="utf-8", errors="replace"), flush=True)
            raise
        finally:
            if (data / "postmaster.pid").is_file():
                subprocess.run([*ctl, "-m", "fast", "stop"], env=env, check=True, timeout=25)


if __name__ == "__main__":
    main()
